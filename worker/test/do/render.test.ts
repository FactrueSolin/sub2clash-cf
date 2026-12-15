// RenderDO 壳测试（docs/worker-do-render-plan.md §6）：
// RenderDO 不依赖 `cloudflare:workers`，可在 vitest（node）里直接 import，
// 覆盖「RenderResult 分类 + nodeList 分支」两个壳职责（管线本体在 core/convert.test.ts）。

import { describe, it, expect } from 'vitest';
import { RenderDO } from '../../src/do/render';
import type { RenderRequest } from '../../src/do/types';
import type { ConvertConfig } from '../../src/core/model/convert-config';
import type { WorkerEnv } from '../../src/infra/config';

const TEMPLATE = `mixed-port: 7890
proxies:
proxy-groups:
  - name: 节点选择
    type: select
    proxies:
      - <all>
      - DIRECT
rules:
  - MATCH,节点选择
`;

const SUB_TEXT = Buffer.from('ss://YWVzLTI1Ni1nY206cGFzc3dvcmQ=@127.0.0.1:8080#DO Node').toString('base64');

function makeDO(env: WorkerEnv = {}): RenderDO {
  return new RenderDO({} as DurableObjectState, env);
}

function request(overrides: Partial<ConvertConfig> = {}, rest: Partial<RenderRequest> = {}): RenderRequest {
  const config: ConvertConfig = {
    clashType: 1,
    subscriptions: ['https://example.com/sub.txt'],
    proxies: null,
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
    ...overrides,
  };
  return { clashType: config.clashType, config, templateText: TEMPLATE, subscriptionTexts: [SUB_TEXT], ...rest };
}

describe('RenderDO.render', () => {
  it('成功 → { ok: true, body: YAML }', async () => {
    const result = await makeDO().render(request());
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.body).toContain('name: DO Node');
      expect(result.body).toContain('mixed-port: 7890');
    }
  });

  it('nodeList 模式 → 仅含 proxies', async () => {
    const result = await makeDO().render(request({ nodeList: true }));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.body).toContain('name: DO Node');
      expect(result.body).not.toContain('proxy-groups');
      expect(result.body).not.toContain('rules');
    }
  });

  it('构建错误 → { ok: false, kind: "build" }（不抛异常）', async () => {
    const result = await makeDO().render(request({}, { templateText: 'proxies: [unclosed' }));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.kind).toBe('build');
      expect(result.message).toContain('TEMPLATE_PARSE_FAILED');
    }
  });

  it('日志级别从 env 读（同 SUB2CLASH_LOG_LEVEL）', () => {
    // 构造不应因日志级别配置而失败；未知级别回退 info（infra/logger.ts）
    expect(() => makeDO({ SUB2CLASH_LOG_LEVEL: 'debug' })).not.toThrow();
    expect(() => makeDO({ SUB2CLASH_LOG_LEVEL: 'nonsense' })).not.toThrow();
  });
});
