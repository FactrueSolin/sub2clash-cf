// 路由契约测试：对应 Go server/route_test.go 的状态码矩阵 + 短链完整生命周期。
// 用假 D1（解释 5 条 SQL）+ 依赖覆盖（无网络）验证路由层行为与 gin 契约对齐。

import { describe, it, expect, beforeEach } from 'vitest';
import { createApp } from '../../src/index';
import { encodeBase64 } from '../../src/core/utils/base64';
import { RenderDO } from '../../src/do/render';
import type { RenderNamespaceLike, RenderRequest, RenderResult } from '../../src/do/types';
import type { WorkerEnv } from '../../src/infra/config';
import type { D1Database } from '@cloudflare/workers-types';

// --- 假 D1：解释 store.ts 的 5 条 SQL ---

interface FakeRow {
  id: string;
  config: string;
  password: string;
  last_request_time: number;
}

class FakeD1 {
  rows = new Map<string, FakeRow>();

  prepare(sql: string) {
    const self = this;
    return {
      bind(...values: unknown[]) {
        return {
          async first<T>() {
            if (sql.startsWith('SELECT')) {
              const row = self.rows.get(String(values[0]));
              return (row ?? null) as T | null;
            }
            return null;
          },
          async run() {
            if (sql.startsWith('INSERT')) {
              const [id, config, password, lastRequestTime] = values as [string, string, string, number];
              if (self.rows.has(id)) {
                throw new Error('UNIQUE constraint failed: short_links.id');
              }
              self.rows.set(id, { id, config, password, last_request_time: lastRequestTime });
              return {};
            }
            if (sql.startsWith('UPDATE')) {
              const row = self.rows.get(String(values[1]));
              if (row) {
                if (sql.includes('config')) {
                  row.config = String(values[0]);
                } else {
                  row.last_request_time = Number(values[0]);
                }
              }
              return {};
            }
            if (sql.startsWith('DELETE')) {
              self.rows.delete(String(values[0]));
              return {};
            }
            throw new Error('unexpected sql: ' + sql);
          },
        };
      },
    };
  }
}

// --- 测试夹具 ---

const TEST_TEMPLATE = `mixed-port: 7890
proxies:
proxy-groups:
  - name: 节点选择
    type: select
    proxies:
      - <countries>
      - DIRECT
rules:
  - MATCH,节点选择
`;

// base64 单行订阅（解码后是 URI 列表）——走 YAML失败→base64 回退链
const SUB_URI = 'ss://YWVzLTI1Ni1nY206cGFzc3dvcmQ=@127.0.0.1:8080#Sub Node';
const SUB_CONTENT = Buffer.from(SUB_URI).toString('base64');

function makeApp(d1: FakeD1) {
  return createApp({
    loadSubscription: async (url: string) => {
      if (url.includes('template')) {
        return TEST_TEMPLATE;
      }
      return SUB_CONTENT;
    },
    fetchSubscriptionUserInfo: async () => 'upload=1; total=2',
  }).fetch;
}

// --- 假 RenderDO 绑定 ---
// 进程内把 stub.render 直接路由到给定的渲染函数（默认是真 RenderDO）：
// Worker→DO 的平台一跳由同构的 namespace/stub 对象替代，路由契约与渲染结果都走真实代码。

function makeRenderNamespace(
  render: (request: RenderRequest) => Promise<RenderResult>,
): RenderNamespaceLike {
  return {
    idFromName: (name: string) => name as unknown as DurableObjectId,
    get: () => ({ render }),
  };
}

function makeRenderDO(): RenderDO {
  return new RenderDO({} as DurableObjectState, {});
}

let d1: FakeD1;
let fetchApp: ReturnType<typeof makeApp>;

function envOf(d1Instance: FakeD1, overrides: Partial<WorkerEnv> = {}): WorkerEnv {
  const renderDO = makeRenderDO();
  return {
    DB: d1Instance as unknown as D1Database,
    RENDER_DO: makeRenderNamespace((request) => renderDO.render(request)),
    ...overrides,
  };
}

function configParam(config: Record<string, unknown>): string {
  return encodeBase64(JSON.stringify(config), true);
}

const BASE_CONFIG = {
  clashType: 1,
  subscriptions: ['https://example.com/sub.txt'],
  proxies: [],
  refresh: false,
  template: '',
  ruleProviders: null,
  rules: null,
  autoTest: false,
  lazy: false,
  sort: '',
  remove: '',
  replace: null,
  nodeList: false,
  ignoreCountryGroup: false,
  userAgent: '',
  useUDP: false,
};

beforeEach(() => {
  d1 = new FakeD1();
  fetchApp = makeApp(d1);
});

async function call(method: string, path: string, body?: unknown): Promise<Response> {
  const init: RequestInit = { method };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers = { 'Content-Type': 'application/json' };
  }
  return await fetchApp(new Request(`http://localhost${path}`, init), envOf(d1));
}

describe('路由状态码矩阵（对应 route_test.go）', () => {
  it('GET /convert/invalid → 400', async () => {
    const res = await call('GET', '/convert/invalid');
    expect(res.status).toBe(400);
  });

  it('POST /short 无 body → 400', async () => {
    const res = await call('POST', '/short');
    expect(res.status).toBe(400);
  });

  it('PUT /short 无 body → 400', async () => {
    const res = await call('PUT', '/short');
    expect(res.status).toBe(400);
  });

  it('GET /short/missing → 401', async () => {
    const res = await call('GET', '/short/issue-76-missing');
    expect(res.status).toBe(401);
    expect(await res.text()).toBe('短链不存在或密码错误');
  });

  it('GET /s/missing → 401', async () => {
    const res = await call('GET', '/s/issue-76-missing');
    expect(res.status).toBe(401);
  });

  it('DELETE /short/missing → 400（Go 版用 400 而非 401）', async () => {
    const res = await call('DELETE', '/short/issue-76-missing');
    expect(res.status).toBe(400);
  });

  it('未知路径 → 404 page not found', async () => {
    const res = await call('GET', '/nope');
    expect(res.status).toBe(404);
    expect(await res.text()).toBe('404 page not found\n');
  });
});

describe('短链完整生命周期', () => {
  it('POST → GET config → GET /s YAML → PUT → DELETE', async () => {
    // 1. 创建（自动 ID + 指定密码）
    const createRes = await call('POST', '/short', {
      config: BASE_CONFIG,
      password: 'pw123',
      id: '',
    });
    expect(createRes.status).toBe(200);
    const created = (await createRes.json()) as { id: string; password: string };
    expect(created.id).toMatch(/^[a-zA-Z0-9]{6}$/);
    expect(created.password).toBe('pw123');

    // 2. 读回配置 JSON
    const configRes = await call('GET', `/short/${created.id}?password=pw123`);
    expect(configRes.status).toBe(200);
    expect(configRes.headers.get('content-type')).toContain('application/json');
    const loadedConfig = (await configRes.json()) as Record<string, unknown>;
    expect(loadedConfig['clashType']).toBe(1);
    expect(loadedConfig['subscriptions']).toEqual(['https://example.com/sub.txt']);

    // 3. /s/ 输出 YAML（含订阅节点 + 国家组）
    const subRes = await call('GET', `/s/${created.id}?password=pw123`);
    expect(subRes.status).toBe(200);
    expect(subRes.headers.get('content-type')).toContain('text/plain');
    const yaml = await subRes.text();
    expect(yaml).toContain('name: Sub Node');
    expect(yaml).toContain('mixed-port: 7890'); // 模板字段保留
    // subscription-userinfo 透传（单订阅）
    expect(subRes.headers.get('subscription-userinfo')).toBe('upload=1; total=2');

    // 4. PUT 更新配置
    const updatedConfig = { ...BASE_CONFIG, remove: 'Sub' };
    const putRes = await call('PUT', '/short', {
      id: created.id,
      config: updatedConfig,
      password: 'pw123',
    });
    expect(putRes.status).toBe(200);
    expect(await putRes.text()).toBe('短链更新成功');

    const reloaded = await call('GET', `/short/${created.id}?password=pw123`);
    const reloadedConfig = (await reloaded.json()) as Record<string, unknown>;
    expect(reloadedConfig['remove']).toBe('Sub');

    // 5. DELETE
    const delRes = await call('DELETE', `/short/${created.id}?password=pw123`);
    expect(delRes.status).toBe(200);

    const goneRes = await call('GET', `/short/${created.id}?password=pw123`);
    expect(goneRes.status).toBe(401);
  });

  it('自定义 ID：重复 → 400 短链已存在', async () => {
    const first = await call('POST', '/short', { config: BASE_CONFIG, password: 'p', id: 'my-id' });
    expect(first.status).toBe(200);
    const second = await call('POST', '/short', { config: BASE_CONFIG, password: 'p', id: 'my-id' });
    expect(second.status).toBe(400);
    expect(await second.text()).toBe('短链已存在');
  });

  it('未指定密码 → 自动生成 8 位随机密码', async () => {
    const res = await call('POST', '/short', { config: BASE_CONFIG, password: '', id: '' });
    expect(res.status).toBe(200);
    const created = (await res.json()) as { password: string };
    expect(created.password).toMatch(/^[a-zA-Z0-9]{8}$/);
  });

  it('空密码短链：GET /s 跳过密码校验；DELETE 严格校验', async () => {
    await call('POST', '/short', { config: BASE_CONFIG, password: '', id: 'nopass' });
    // GET /s/:id 无密码参数 → 空密码豁免 → 200
    const getRes = await call('GET', '/s/nopass');
    expect(getRes.status).toBe(200);
    // DELETE 严格相等：错误密码 → 401（无豁免，Go 同款）
    const delRes = await call('DELETE', '/short/nopass?password=wrong');
    expect(delRes.status).toBe(401);
    // 空密码对空密码 → 成功
    const delOk = await call('DELETE', '/short/nopass?password=');
    expect(delOk.status).toBe(200);
  });

  it('密码错误 → 401（GET /s 与 GET /short）', async () => {
    await call('POST', '/short', { config: BASE_CONFIG, password: 'secret', id: 'pw-link' });
    expect((await call('GET', '/s/pw-link?password=wrong')).status).toBe(401);
    expect((await call('GET', '/short/pw-link?password=wrong')).status).toBe(401);
    expect((await call('GET', '/s/pw-link?password=secret')).status).toBe(200);
  });

  it('PUT 密码错误 → 401', async () => {
    await call('POST', '/short', { config: BASE_CONFIG, password: 'secret', id: 'pw-link2' });
    const res = await call('PUT', '/short', { id: 'pw-link2', config: BASE_CONFIG, password: 'wrong' });
    expect(res.status).toBe(401);
    expect(await res.text()).toBe('短链不存在或密码错误');
  });

  it('POST /short 缺 config → required 校验文案', async () => {
    const res = await call('POST', '/short', { password: 'p', id: '' });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("Field validation for 'Config' failed on the 'required' tag");
  });

  it('PUT /short 缺 password/id → required 校验', async () => {
    const res = await call('PUT', '/short', { config: BASE_CONFIG });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("Field validation for 'Password' failed on the 'required' tag");
  });
});

describe('GET /convert/:config', () => {
  it('有效配置 → YAML 输出', async () => {
    const res = await call('GET', `/convert/${configParam(BASE_CONFIG)}`);
    expect(res.status).toBe(200);
    const yaml = await res.text();
    expect(yaml).toContain('name: Sub Node');
    expect(res.headers.get('subscription-userinfo')).toBe('upload=1; total=2');
  });

  it('sub 与 proxy 同时为空 → 400 参数错误', async () => {
    const res = await call('GET', `/convert/${configParam({ ...BASE_CONFIG, subscriptions: [], proxies: [] })}`);
    expect(res.status).toBe(400);
    expect(await res.text()).toBe('参数错误: sub 和 proxy 不能同时为空');
  });

  it('sub 格式错误 → 400', async () => {
    const res = await call(
      'GET',
      `/convert/${configParam({ ...BASE_CONFIG, subscriptions: ['ftp://example.com'], proxies: [] })}`,
    );
    expect(res.status).toBe(400);
    expect(await res.text()).toBe('参数错误: sub 格式错误');
  });

  it('Rule-Provider 名称重复 → 400', async () => {
    const res = await call(
      'GET',
      `/convert/${configParam({
        ...BASE_CONFIG,
        ruleProviders: [
          { name: 'dup', behavior: 'domain', url: 'https://a.example.com/r.yaml', group: 'g', prepend: false },
          { name: 'dup', behavior: 'domain', url: 'https://b.example.com/r.yaml', group: 'g', prepend: false },
        ],
      })}`,
    );
    expect(res.status).toBe(400);
    expect(await res.text()).toBe('参数错误: Rule-Provider 名称重复');
  });

  it('nodeList 模式 → 仅含 proxies', async () => {
    const res = await call('GET', `/convert/${configParam({ ...BASE_CONFIG, nodeList: true })}`);
    expect(res.status).toBe(200);
    const yaml = await res.text();
    expect(yaml).toContain('name: Sub Node');
    expect(yaml).not.toContain('proxy-groups');
    expect(yaml).not.toContain('rules');
  });

  it('remove 正则过滤节点', async () => {
    const res = await call('GET', `/convert/${configParam({ ...BASE_CONFIG, remove: 'Sub' })}`);
    expect(res.status).toBe(200);
    const yaml = await res.text();
    expect(yaml).not.toContain('name: Sub Node');
  });
});

describe('Worker → RenderDO 边界', () => {
  it('Worker 先完成 I/O：模板文本与订阅文本交给 DO', async () => {
    let captured: RenderRequest | undefined;
    const env = envOf(d1, {
      RENDER_DO: makeRenderNamespace(async (request) => {
        captured = request;
        return { ok: true, body: 'rendered\n' };
      }),
    });
    const res = await fetchApp(
      new Request(`http://localhost/convert/${configParam(BASE_CONFIG)}`),
      env,
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('rendered\n');
    expect(captured?.templateText).toBe(TEST_TEMPLATE);
    expect(captured?.subscriptionTexts).toEqual([SUB_CONTENT]);
    expect(captured?.clashType).toBe(BASE_CONFIG.clashType);
  });

  it("RenderResult kind='build' → 500 + 错误文案", async () => {
    const env = envOf(d1, {
      RENDER_DO: makeRenderNamespace(async () => ({ ok: false, kind: 'build', message: 'boom' })),
    });
    const res = await fetchApp(
      new Request(`http://localhost/convert/${configParam(BASE_CONFIG)}`),
      env,
    );
    expect(res.status).toBe(500);
    expect(await res.text()).toBe('boom');
  });

  it("RenderResult kind='marshal' → 500 + 'YAML序列化失败: ' 前缀", async () => {
    const env = envOf(d1, {
      RENDER_DO: makeRenderNamespace(async () => ({ ok: false, kind: 'marshal', message: 'bad yaml' })),
    });
    const res = await fetchApp(
      new Request(`http://localhost/convert/${configParam(BASE_CONFIG)}`),
      env,
    );
    expect(res.status).toBe(500);
    expect(await res.text()).toBe('YAML序列化失败: bad yaml');
  });

  it('RENDER_DO 绑定缺失 → 500（仅渲染路由受影响）', async () => {
    const res = await fetchApp(
      new Request(`http://localhost/convert/${configParam(BASE_CONFIG)}`),
      envOf(d1, { RENDER_DO: undefined }),
    );
    expect(res.status).toBe(500);
    expect(await res.text()).toBe('RENDER_DO binding is not configured');

    // 短链 CRUD（不涉及渲染）仍正常
    const created = await fetchApp(
      new Request('http://localhost/short', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ config: BASE_CONFIG, password: 'p', id: 'no-render' }),
      }),
      envOf(d1, { RENDER_DO: undefined }),
    );
    expect(created.status).toBe(200);
  });

  it('DO 渲染抛异常 → 500 + 错误文案', async () => {
    const env = envOf(d1, {
      RENDER_DO: makeRenderNamespace(async () => {
        throw new Error('DO overloaded');
      }),
    });
    const res = await fetchApp(
      new Request(`http://localhost/convert/${configParam(BASE_CONFIG)}`),
      env,
    );
    expect(res.status).toBe(500);
    expect(await res.text()).toBe('DO overloaded');
  });
});