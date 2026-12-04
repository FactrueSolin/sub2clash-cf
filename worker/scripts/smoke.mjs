// wrangler dev 冒烟测试：短链全流程 + 真实模板拉取。
// 用法：node smoke.mjs（需 wrangler dev 在 8787 端口运行）
const BASE = 'http://127.0.0.1:8787';

const config = {
  clashType: 1,
  subscriptions: null,
  proxies: ['ss://YWVzLTI1Ni1nY206cGFzc3dvcmQ=@127.0.0.1:8080#Smoke Test Node'],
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

async function main() {
  // 1. 静态首页
  const home = await fetch(BASE + '/');
  console.log('GET / ->', home.status, home.headers.get('content-type'));
  const homeBody = await home.text();
  console.log('  contains app script:', /assets\/index-.*\.js/.test(homeBody));

  // 2. POST /short
  const createRes = await fetch(BASE + '/short', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ config, password: 'smoke', id: '' }),
  });
  const created = await createRes.json();
  console.log('POST /short ->', createRes.status, JSON.stringify(created));
  if (!created.id) throw new Error('no id returned');

  // 3. GET /short/:id
  const configRes = await fetch(`${BASE}/short/${created.id}?password=smoke`);
  const loaded = await configRes.json();
  console.log('GET /short/:id ->', configRes.status, 'proxies:', JSON.stringify(loaded.proxies));

  // 4. GET /s/:id —— 真实模板拉取（GitHub raw）+ D1 + 缓存
  const subRes = await fetch(`${BASE}/s/${created.id}?password=smoke`);
  const yaml = await subRes.text();
  console.log('GET /s/:id ->', subRes.status, 'bytes:', yaml.length);
  console.log('  contains generated node:', yaml.includes('Smoke Test Node'));
  console.log('  contains country group:', yaml.includes('其他地区'));
  console.log('  template field preserved:', yaml.includes('mixed-port: 7890'));
  if (subRes.status !== 200) {
    console.log('  error body:', yaml.slice(0, 400));
  }

  // 5. 第二次 GET /s/:id —— 应命中 Cache API 缓存（快）+ last_request_time 更新
  const t0 = Date.now();
  const subRes2 = await fetch(`${BASE}/s/${created.id}?password=smoke`);
  console.log('GET /s/:id (2nd) ->', subRes2.status, `(${Date.now() - t0}ms, 缓存命中)`);

  // 6. PUT /short
  const updated = { ...config, remove: 'Smoke' };
  const putRes = await fetch(BASE + '/short', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: created.id, config: updated, password: 'smoke' }),
  });
  console.log('PUT /short ->', putRes.status, await putRes.text());

  // 7. DELETE /short/:id
  const delRes = await fetch(`${BASE}/short/${created.id}?password=smoke`, { method: 'DELETE' });
  console.log('DELETE /short/:id ->', delRes.status);

  // 8. 删除后 404/401
  const goneRes = await fetch(`${BASE}/short/${created.id}?password=smoke`);
  console.log('GET after delete ->', goneRes.status, '(expect 401)');

  // 9. 密码错误
  const wrongPw = await fetch(`${BASE}/short/${created.id}?password=wrong`);
  console.log('wrong password ->', wrongPw.status, '(expect 401)');
}

main().catch((e) => {
  console.error('SMOKE FAILED:', e);
  process.exit(1);
});