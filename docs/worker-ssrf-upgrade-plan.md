# sub2clash Worker 安全升级计划 —— 对齐上游 v1.1.5 SSRF 修复

> 状态：**已实施，本地验证通过**（核心守卫 + 重定向逐跳复验；190 测试全绿、typecheck 无错误）
> 日期：2026-12-14（计划定稿）/ 2026-12-14（实施落地）
> 触发：上游 bestnite/sub2clash **v1.1.5**（commit `12b277f`，安全公告 [GHSA-pq68-2772-hm27](https://github.com/bestnite/sub2clash/security/advisories/GHSA-pq68-2772-hm27)，严重性 **HIGH**，2026-12-14 发布）
> 关联：`docs/refactor-cloudflare-workers.md` §4.2（模块映射 `common/request.go` → `infra/http.ts`）、§4.8（容差清单）
>
> 决策记录：
> - 2026-12-14 FactrueSolin：同意更改范围 = 唯一出口 `fetchWithRetry` 加**语法级守卫**（scheme=http/https、拒 userinfo、字面 IP 用 `isPublicAddr` 分类、拒保留域名后缀）+ **重定向逐跳复验（≤10 跳）**
> - 2026-12-14 FactrueSolin：指导原则——「**原则上 API 响应要和上游保持一致，但内网访问攻击在 Cloudflare 上不存在，所以只同步必要的 API 行为**」
> - 2026-12-14 FactrueSolin：同意开始实施，按建议项执行（D1 复用 `NETWORK_REQUEST_FAILED` / D2 userinfo 一律拒 / D3 实现重定向 / D4 不拦 `.local`/`.internal`/`.onion` / D5 核心守卫先行、重定向阶段 2）
>
> 实施摘要（2026-12-14）：
> - 新增 `worker/src/infra/ssrf.ts`：`isPublicAddr`（IPv4/IPv6 解析 + 分类，对齐 Go netip）+ `assertPublicUrl`（对齐 Go `validateOutboundURL`）+ `OutboundBlockedError`（不可重试）。
> - `worker/src/infra/http.ts`：`fetchWithRetry` 入口校验初始 URL；新增 `fetchFollowingRedirects`（`redirect:'manual'` 逐跳复验 + ≤10 跳），被拦错误不进重试。
> - 测试：`test/infra/ssrf.test.ts`（26 例，移植 Go `request_test.go` 矩阵）+ `test/infra/http.test.ts`（6 例，守卫/重定向/不重试/封顶）。全套 190 例全绿。
> - 错误契约：守卫抛 `OutboundBlockedError`，由现有路径包装为 `SUBSCRIPTION_LOAD_FAILED`/`TEMPLATE_LOAD_FAILED`/`NETWORK_REQUEST_FAILED`，API 可见错误码与上游路径一致；日志复用现有 `load subscription failed`/`load template failed`。

---

## 1. 背景与动机

### 1.1 上游改了什么（有据可查）

上游 v1.1.5 是一次**正式的高危安全发布**，不是普通迭代：

- **官方安全公告 GHSA-pq68-2772-hm27**，严重性 HIGH，2026-12-14 07:41 UTC 发布；修复提交后 14 分钟切 release（协调式安全发布节奏）。暂无 CVE/CVSS 分数，公告未署名外部报告人。
- **漏洞本质**：sub2clash 对用户提供的订阅/模板 URL **未校验就发起服务端请求**（教科书式 SSRF）。公告原文：远程攻击者可让服务器连接 **loopback、私网、link-local、云 metadata 地址，且可经重定向达成**。
- **受影响路径**（与下文 parity 映射一一对应）：`GET` 订阅、`GET` 模板、`HEAD` user-info，经 `/convert/:config` 与短链。
- **修复内容**（`common/request.go`，唯一出站 HTTP 客户端工厂 `Request()`）：60s 超时；`Proxy:nil` 忽略代理环境变量；自定义 `DialContext` 在**连接时**解析主机名并要求**所有**解析 IP 为公网后按 IP 拨号（防 DNS rebinding）；重定向逐跳校验 + 上限 10 跳；`isPublicAddr` 拒绝 私网/环回/链路本地/组播/未指定/**CGNAT 100.64.0.0/10**/**基准段 198.18.0.0/15**，`Unmap()` 归一 IPv4-mapped IPv6。

### 1.2 为什么对 Go 版是高危

Go 版是**自托管**形态（单二进制 / Docker，跑在用户自己的服务器/云主机/VPC）。它的网络位置能触达：

- **云 metadata（169.254.169.254）→ 窃取实例凭据**（IAM role token 等）；
- **内网/私网服务（RFC1918）→ 内网穿透**；
- **localhost 管理面板/数据库**。

公告给的 workaround（「禁止服务主机访问内网和 link-local」）印证：风险根因是**主机的网络位置**。

### 1.3 Worker 版威胁模型为何不同

Worker 版跑在 **Cloudflare 边缘网络**，不是用户基础设施：

- **Cloudflare 运行时默认只允许 fetch 公网地址**（workerd 作者确认，即为防 SSRF）；私网/环回/link-local/metadata 在**连接层**即被拦截。
- Worker 不跑在有 metadata 端点、能触达用户 VPC/localhost 的位置；「主机名解析到私网」的场景由平台连接层兜底。
- 因此 **Go 公告里的高危场景在 Worker 上结构性不成立**。

> 附：本次合并（`047d750`）已把上游 v1.1.5 的 Go 修复带入仓库根目录（参考用 Go 代码现为已修补版本）；但**实际部署产物是 Worker**（clash.sereniblue.com），Go 代码不部署。

---

## 2. 指导原则与范围

### 2.1 原则（用户原话）

> 原则上 API 的响应要和上游保持一致，但是内网访问攻击在 Cloudflare 上不存在，所以只同步必要的 API 行为。

落地方式：**对上游修复的每个要素，判断它是否影响「用户/客户端可观测的 API 行为」**。影响 → 同步（parity）；只针对 Cloudflare 上不存在的威胁场景、或不改变 API 可观测行为 → 不同步（避免过度工程）。

### 2.2 威胁模型对比

| 维度 | Go 版（自托管） | Worker 版（Cloudflare 边缘） |
| --- | --- | --- |
| 运行位置 | 用户服务器/VPC/云主机 | Cloudflare 边缘网络 |
| 触达云 metadata（169.254.169.254） | ✅ 能 → 窃凭据 | ❌ 运行时不向用户代码暴露 |
| 触达内网/私网（RFC1918） | ✅ 能 → 内网穿透 | ❌ **平台默认拦截** |
| 触达 localhost/本机服务 | ✅ 能 | ❌ 跑在 CF 机房，无用户本机 |
| 平台默认 SSRF 防护 | ❌ 无，需应用层自拦 | ✅ **默认仅允许 fetch 公网** |
| 实际严重性 | **HIGH（官方公告）** | 低（最危险场景已被平台兜底） |

**结论**：对 Worker 而言这不是「要不要打安全补丁」，而是「要不要与上游行为对齐 + 要不要不把安全完全押在未文档化的平台行为上」。

### 2.3 范围决策矩阵（只同步必要的 API 行为）

| 上游修复要素 | 是否同步 | 理由 |
| --- | --- | --- |
| scheme 限 http/https | ✅ 同步 | **API 行为**：非 http(s) 目标得到确定的 sub2clash 错误，而非漏出平台/TypeError；对齐 `validateOutboundURL` |
| 拒 URL userinfo | ✅ 同步（建议一律拒） | **API 行为**：对齐 `validateOutboundURL`；合法订阅不带 userinfo；与 Go 初始请求行为的细微差异见决策点 D2 |
| 字面 IP 分类 `isPublicAddr`（环回/私网/链路本地/组播/未指定/CGNAT/基准段/IPv4-mapped） | ✅ 同步 | **API 行为**：IP 字面目标得到 sub2clash 拦截错误契约，而非 Cloudflare 通用网络错误；纯函数零成本 |
| `localhost`/`.localhost` 主机名拦截 | ✅ 同步 | **API 行为**：上游拦环回（localhost 解析到 127.0.0.1）；语法等价拦截 |
| 重定向逐跳复验 + ≤10 跳上限 | ✅ 同步（已同意，可分离） | **API 行为**：对齐上游重定向策略；**最复杂部分**，安全已由平台兜底，可独立成阶段（D3/ D5） |
| 保留域名后缀 `.local`/`.internal`/`.onion` | ⚠️ 可选（默认不做） | 上游 Go 未显式拦这些后缀（靠解析）；属额外加固，非「必要 API 行为」（D4） |
| DoH / 主机名解析校验 | ❌ 不同步 | Workers 无 DNS API 做不到；主机名→私网已由平台连接层拦截；DoH 徒增延迟+依赖 |
| 拨号时 IP 钉选（`safeDialContext`） | ❌ 不同步（不可行） | Workers 无自定义 transport/dialer，JS 钉不住解析后 IP；平台在连接层强制 |
| 忽略 HTTP(S)_PROXY（`Proxy:nil`） | ❌ 不同步（不适用） | Workers fetch 无代理环境变量概念 |
| 60s 客户端超时 | ❌ 非本范围 | 非 SSRF 专属；如需可另加 `AbortSignal.timeout`（不在本计划） |
| TEST-NET/保留段更严拦截 | ❌ 不同步（对齐 Go） | Go 放行 192.0.2.0/24 等；对齐 Go 避免过度严格 |

---

## 3. 技术设计

### 3.1 守卫模块 `worker/src/infra/ssrf.ts`（新增，纯函数、无平台依赖）

- **`isPublicAddr(hostname): boolean`** —— 移植 Go `isPublicAddr`。这是新增代码的主体（需手写 IPv4/IPv6 解析 + 网段判定，JS 无内置 IP 分类）：
  - 输入为 `GoUrl.hostname`（Go `Hostname()` 语义：IPv6 已去括号、去端口，实测确认）。
  - 判定字面 IP（IPv4 点分 / IPv6）；若是，解析并分类：须为全局单播，且非 私网/环回/链路本地/组播/未指定/CGNAT(100.64.0.0/10)/基准段(198.18.0.0/15)；IPv4-mapped IPv6（`::ffff:x.x.x.x`）先 `Unmap` 归一为 IPv4 再判。
  - **对齐 Go 边界**：放行 TEST-NET（192.0.2.0/24 等），拦截 CGNAT/基准段。
- **`assertPublicUrl(rawUrl): void`** —— 移植 Go `validateOutboundURL`，拦截即抛专用错误（见 §3.4）：
  - 用 **`go-url.ts` 的 `goParseRequestURI`/`goUrlParse`** 解析（与 Go `net/url` 对齐，容差清单 §4.8#1 的要求；勿用 WHATWG URL）。
  - `scheme` 必须 http/https（`GoUrl.scheme` 已小写）；否则拦。
  - `user`（userinfo）存在 → 拦。
  - `hostname` 为空 → 拦。
  - `hostname` 为字面 IP → `isPublicAddr` 须通过；否则拦。
  - `hostname` 为 `localhost`/`.localhost` → 拦。
  - 其余（公网主机名）→ **语法级放行**（解析交给平台，见 §3.5）。

### 3.2 接入 `fetchWithRetry`（`worker/src/infra/http.ts`）

- 在 `fetchWithRetry` 的**重试循环之前**调用 `assertPublicUrl(url)`：拦截 → 直接抛错，**不进重试、不调 fetch**（被拦目标不应重试，须避免落入 catch-retry 分支）。
- `fetchSubscriptionUserInfo`（HEAD）与 `createSubscriptionLoader`（GET，覆盖订阅 + HTTP 模板）**都经 `fetchWithRetry`**，自动继承守卫，二者无需改动——与 Go 用单一 `Request()` 工厂同构。
- 重试语义不变（429/≥500 除 501/网络错误、100ms–2s 指数退避 + 抖动、尊重 Retry-After）。

### 3.3 重定向逐跳复验（≤10 跳）

- `fetchWithRetry` 的 fetch 改 `redirect: 'manual'`，新增重定向循环：
  - 遇 3xx（301/302/303/307/308）→ 读 `Location` → 相对 URL 按当前 URL 解析（标准 RFC 解析，此路径非 parity 关键，可用 WHATWG URL）→ `assertPublicUrl(newUrl)` → 跳数 +1 → 重新 fetch。
  - 方法保持：sub2clash 只用 GET/HEAD；303 → 转 GET（实现时核对）。
  - **跳数上限 10**（对齐 Go `len(via) >= 10`），超限 → 抛拦截错误。
  - 非 3xx → 按原逻辑返回响应（进入重试判定）。
- **复杂度提示**：这是全计划最复杂的部分（手动重定向循环 + 与重试逻辑协同 + HEAD/方法保持）。由于平台已拦截私网 IP 跳，本部分的**主要价值是对齐上游重定向策略（跳数、逐跳校验的错误文案）**，安全增益在 Cloudflare 上很小。建议**独立成阶段**（§10），若需最小化可裁剪（D3）。

### 3.4 错误契约与日志

- 拦截抛 `CommonError`。**建议复用 `NETWORK_REQUEST_FAILED`**（`newNetworkRequestError(url, cause)`）：保持错误面与 Go 一致（Go 拦截也走网络/请求错误路径），HTTP 状态/文案形态沿用现有订阅加载错误路径（已被 158 测试 parity 覆盖）。替代方案（新增 `OUTBOUND_BLOCKED` 码）见 D1。
- cause 文案清晰可诊断，如 `outbound request target is not allowed: <host> (<reason>)`。
- **可观测性**：拦截时记结构化日志 `debug('outbound blocked', { host, reason })`。⚠️ `fetchWithRetry` 当前无 logger——需把 `debug` 回调从 `coreDeps`（`index.ts` 已注入 `logger.debug`）接线到 `fetchWithRetry`（`createSubscriptionLoader` 已有 `debug`；`fetchSubscriptionUserInfo` 需加参数，属小改动）。
- **脱敏**：日志/reason 只保留主机名，**不记 userinfo/密码、不记完整 query**（避免泄漏订阅参数）。

### 3.5 有意不做的（及原因）

- **DoH 解析、拨号时 IP 钉选、代理绕过**：见 §2.3——Workers 不可行 / 平台已兜底 / 不适用。
- **「主机名解析到私网 IP」场景**（Go 靠拨号校验、Worker 语法校验够不着的那部分）：**依赖 Cloudflare 平台连接层兜底**，作为容差记入文档（§7）。这也是本计划唯一无法用应用层完全复现的上游行为，须在 §8 实测验证平台覆盖。

---

## 4. 行为映射（API parity）

以 `sub`/模板 URL 为输入，对比三态：

| 场景 | Go v1.1.5 | Worker 现状 | Worker 升级后 |
| --- | --- | --- | --- |
| 正常公网 https 订阅 | 拉取 → YAML | 同左 | 同左（守卫放行） |
| `http://127.0.0.1/x` | 拦截 → 错误 | 平台拦 → 通用网络错误 → 500 | **守卫拦 → sub2clash 错误契约** |
| `http://169.254.169.254/…` | 拦截 → 错误 | 平台拦 → 通用错误 | 守卫拦 → sub2clash 错误 |
| `http://10.0.0.1/x`、`http://192.168.1.1/x` | 拦截 → 错误 | 平台拦 → 通用错误 | 守卫拦 → sub2clash 错误 |
| `http://localhost/x` | 拦截（解析到 127.0.0.1） | 平台拦 → 通用错误 | 守卫拦（localhost）→ sub2clash 错误 |
| `file:///etc/passwd`、`ftp://…` | 拒绝（非法 scheme） | fetch 抛 TypeError → 网络错误 | 守卫拦（scheme）→ sub2clash 错误 |
| `http://user:pass@example.com/x`（公网） | 初始请求放行（dial 只校验 host） | fetch 照常 | 守卫拦（userinfo）——略严，见 D2 |
| 公网主机名 → 公网 IP | 拉取 → YAML | 同左 | 同左（守卫放行） |
| 公网主机名 → 私网 IP（内部 DNS/rebinding） | 拦截（dial 解析到私网） | 平台连接层拦 → 通用错误 | **守卫够不着 → 平台兜底 → 通用错误（容差，§7）** |
| 重定向到私网 IP | 逐跳拦截 → 错误 | 平台拦该跳 → 通用错误 | 守卫逐跳复验 → sub2clash 错误 |
| 重定向链 >10 跳 | 错误「stopped after 10 redirects」 | fetch 跟随至 ~20 → 错误 | 守卫封顶 10 → sub2clash 错误 |

**要点**：升级后，「应用层能判定的拦截」与上游错误契约一致；唯一残留容差是「主机名解析到私网」依赖平台兜底（错误文案不同，但同样被拦、同样报错）。

---

## 5. 实施步骤

1. **新增 `worker/src/infra/ssrf.ts`**：IPv4/IPv6 解析 + `isPublicAddr` + `assertPublicUrl`（纯函数，复用 `go-url.ts` 解析）。
2. **改 `worker/src/infra/http.ts` `fetchWithRetry`**：循环前 `assertPublicUrl(url)`；接线 `debug` 回调用于拦截日志。
3. **（阶段 2）重定向逐跳复验**：`redirect:'manual'` + 重定向循环 + ≤10 跳（§3.3）。
4. **错误契约**：复用 `newNetworkRequestError` + 拦截日志（脱敏）；如需新增错误码见 D1。
5. **测试**：见 §6。
6. **文档**：见 §7。
7. **验证**：见 §8。

> 依赖接线小改动：`fetchSubscriptionUserInfo` 需接收 `debug` 参数，`index.ts` 注入 `logger.debug`（现成）。

---

## 6. 测试

- **新增 `worker/test/infra/ssrf.test.ts`**（目录随模块位置新建）。
- **移植 Go `request_test.go` 矩阵**（纯函数单测，无网络）：
  - `assertPublicUrl` 拦截：`file://`、`ftp://`、userinfo、`127.0.0.1`、`localhost`、`169.254.169.254`、`10/172.16/192.168`、`100.64/10`、`198.18/15`、`::1`、`fc00::`、`fe80::`、`::ffff:127.0.0.1`。
  - `assertPublicUrl` 放行：`8.8.8.8`、`1.1.1.1`、`example.com`（语法级）。
  - `isPublicAddr` 边界：IPv4-mapped、CGNAT、基准段、组播、未指定、TEST-NET（放行）。
- **集成测试（注入假 fetch）**：断言被拦 URL 在 fetch 调用前即抛错（fetch mock 未被调用）；公网 URL 正常透传。
- **重定向测试**（若实现阶段 2）：mock fetch 返回 3xx → 断言逐跳复验、>10 跳抛错。
- **约定**：沿用现有 DI（`CoreDeps` overrides / `NO_NETWORK_DEPS`），不打真实网络。
- **基线**：`pnpm test`（现有 **158 例全绿** + 新增）+ `pnpm typecheck`（现无错误）。

---

## 7. 文档更新

- **`docs/refactor-cloudflare-workers.md` §4.8 容差清单**新增 SSRF parity 条目：
  - 说明 Worker 版在 `fetchWithRetry` 出口以语法级守卫拦截 环回/私网/链路本地/metadata/CGNAT/基准段 目标，对齐上游 v1.1.5 拦截语义与错误契约。
  - 记录**有意差异**：(a) 无拨号时 IP 钉选 / 无 DoH（Workers 无 DNS API，依托 Cloudflare 平台连接层 SSRF 兜底）；(b)「主机名解析到私网 IP」由平台保障、应用层守卫不覆盖（容差）；(c) userinfo 一律拒（较 Go 初始请求行为略严）；(d) 重定向 ≤10 跳对齐。
- **README「与原版区别」**：可选加一句 SSRF 防护说明（平台 + 应用层守卫）。

---

## 8. 验证

- `pnpm test` 全绿（158 + 新增 SSRF 测试）；`pnpm typecheck` 无错误。
- `wrangler dev` 本地冒烟：提交私网 sub（如 `http://127.0.0.1/x`）→ 预期拦截错误；提交公网 sub → 正常。
- **平台覆盖实测（关键）**：在生产 Workers 实测平台对 **CGNAT（100.64.0.1）、基准段（198.18.0.1）、重定向到私网 IP** 的拦截行为——决定守卫是否需显式补这些段（若平台不覆盖 CGNAT/基准段，守卫显式拦截正好补位）。此实测同时支撑 §7 容差清单。
- **无需 Go 环境**：SSRF 测试为自包含纯函数 + 注入 fetch，不依赖字节级 E2E golden diff（开发机无 Go 的限制不影响本计划）。

---

## 9. 决策点（待确认）

| # | 决策点 | 建议 | 备选 |
| --- | --- | --- | --- |
| D1 | 错误契约 | 复用 `NETWORK_REQUEST_FAILED`（错误面与 Go 一致）+ 拦截日志 | 新增 `OUTBOUND_BLOCKED` 码（语义清晰但改错误面） |
| D2 | userinfo | 一律拒（对齐 `validateOutboundURL`，略严于 Go 初始请求但无害） | 严格对齐 Go（初始请求放行、仅重定向拒） |
| D3 | 重定向逐跳复验 | 实现（对齐上游，已同意） | 裁剪（平台已覆盖私网跳安全，仅留守卫） |
| D4 | `.local`/`.internal`/`.onion` 后缀 | 默认不做（对齐 Go，非必要 API 行为） | 默认拦截（额外加固） |
| D5 | 阶段划分 | 核心守卫先行，重定向独立成阶段 2 | 一次做完 |

---

## 10. 工作量、上线与紧迫性

- **工作量**：核心守卫（`ssrf.ts` + `fetchWithRetry` 接线 + 测试）≈ **0.5 天**；重定向逐跳复验（若做）≈ **0.5 天**（最复杂，需仔细测试）；文档 + 验证 ≈ **0.25 天**。
- **上线**：提交 →（授权后）push → `pnpm deploy`（wrangler 已登录）。**无新增环境变量、无 D1 迁移**；回滚 = revert 提交重新部署。
- **紧迫性**：**低**。这是 parity/加固项，非紧急补丁——Cloudflare 平台已覆盖最危险场景（metadata/私网/环回），可排期实施，不必赶。
- **关联待办**：本次上游合并提交 `047d750` **尚未 push 到 `origin`**（需授权）；与本安全升级相互独立。
