# sub2clash 模板渲染管线迁移 Durable Objects 方案

> 2026-12-15 编制。关联文档：`refactor-cloudflare-workers.md`（Workers 迁移总计划：§2 平台事实、§4 设计、§4.8 容差清单、§5 决策）、`worker-ssrf-upgrade-plan.md`。
> 本计划针对新目标：**在 Workers Free 计划上运行**。注意 2026-07-14 已决策使用 Workers Paid（总计划 §5.1）——若维持 Paid，CPU 本就不是约束，本计划为可选项（仅剩性能余量收益）；若目标是转回 Free，则按本计划执行。
> 2026-12-15 反馈落实：① FactrueSolin 确认 **DO 的 CPU 渲染时间大于 Worker**（以 DO limits 表默认 30 s 为准），**取消 M0 探测实验**；② 赞成**方案一（Render DO）**架构（见 §9）。

## 0. 结论摘要

1. **前提（核实完毕）**：“DO 免费版没有 CPU 渲染时间限制”与现行官方文档不符。DO 的 CPU 限制是**每请求默认 30 s、可经 `limits.cpu_ms` 配置至 5 min**（DO limits 表，无计划限定词），而非“无限制”；且 DO FAQ 的另一处表述（“与 Workers 相同的每次调用 CPU 限制”，Free 即 10 ms）与该表矛盾（cloudflare/cloudflare-docs#35901，open）——仅作背景记录，不采纳。**结论：DO 的 CPU 渲染时间大于 Worker（FactrueSolin 确认），30 s ≫ 本管线需求，迁移方向成立；不做探测实验，直接开工。**
2. **架构（已确认，2026-12-15 FactrueSolin 赞成）**：Worker 保留全部 I/O 与路由（静态资产、D1 短链、Cache API 订阅缓存、重试、SSRF 守卫、userinfo HEAD）；渲染管线拆为“加载输入（Worker）+ 纯计算渲染（DO）”。DO 零 I/O、零状态、无新平台原语，可按纯函数单测。
3. **工作量**：约 3–4 天（无探测环节；含部署验证）。
4. **兜底**：若生产验证出现 CPU 超限、配额或其他平台问题 → 回退 Workers Paid（2026-07 已决策，CPU 非约束）或申请提额；按约定“同一问题三种办法都失败即求助人类”，不在失败路径上无限重试。

## 1. 背景与动机

- Workers Free：每请求 CPU 10 ms（Workers limits 页，2026-12-15 核实）。本项目渲染管线超过该限额，证据是具体的：
  - 默认 CLASH 转换（`clashType=1`，冒烟用例同款）每次请求都要拉取并 `parseDocument` **427 KB 的 `template_clash.yaml`**（`templates/template_clash.yaml` 实测 427,321 字节；经 Cache API 缓存的只是拉取结果，**解析每请求都要重做**——模板树是逐请求就地修改的输出真源，解析结果无法跨请求复用）；
  - 叠加订阅解析（YAML→URI→Base64 回退链、10 协议 parser）、`dedupeProxies` 的逐节点 `marshalProxyKey` 序列化、国家分组排序、最终 `stringify`，10 ms 必然击穿。
- Durable Objects 在 Free 计划可用（2025-04 changelog：“Durable Objects can now be used with zero commitment on the Workers Free plan”，每个 Worker 请求都可调用 DO），仅支持 SQLite 存储后端。
- 目标：把 CPU 重活搬到 DO，Worker 自身 CPU 控制在 10 ms 内，整体跑在 Free 计划。

## 2. 平台事实核实（2026-12-15，developers.cloudflare.com）

| # | 事实 | 值 | 来源 | 对本方案的影响 |
| --- | --- | --- | --- | --- |
| 1 | Workers Free 限额 | 10 ms CPU/调用；100k 请求/天；128 MB；50 子请求/请求 | Workers limits 页 | 现状瓶颈 |
| 2 | DO 可用性 | Free 可用，仅 SQLite 存储后端 | DO limits/pricing 页 | 迁移可行 |
| 3 | DO CPU/请求 | **默认 30 s，可经 `limits.cpu_ms` 配至 5 min**；每个传入 HTTP 请求/WS 消息重置预算 | DO limits 表（无计划限定词） | **已确认为准**（2026-12-15 FactrueSolin）：Free 上 30 s ≫ 管线需求 |
| 4 | DO CPU 文档矛盾（背景，已决议） | DO FAQ：“have the same per invocation CPU limits as any Workers do”→ Free 即 10 ms；与 #3 冲突。cloudflare-docs#35901（open，2026-12-01）正是问 SQLite-backed DO 在 Free 上到底适用哪个 | DO FAQ + GitHub issue | **已决议（2026-12-15 FactrueSolin）**：DO CPU 渲染时间 > Worker，以 #3 limits 表为准；FAQ 表述不采纳，不做实验 |
| 5 | DO 墙钟时间 | RPC/HTTP 调用无硬墙钟限制（调用方保持连接即可）；alarm 15 min | DO limits “Wall time limits” 表 | 渲染无墙钟风险 |
| 6 | DO Free 配额 | 100k 请求/天 + 13,000 GB-s/天 duration；超限后操作可能报错，00:00 UTC 重置 | DO pricing 页 | 个人量级充足（13k GB-s ≈ 128 MB 下 ~28 小时活跃时长/天）；M4 观测 |
| 7 | DO 存储 Free | 5 GB/账户（limits 表）vs 1 GB（FAQ SQLITE_FULL 段）——文档亦矛盾；键+值 ≤ 8 MB/条 | DO limits/FAQ | 推荐方案**不使用 DO 存储**，规避该矛盾与限制 |
| 8 | DO 运行模型 | 单实例单线程；软上限 1000 rps；过载排队后报错；并发出站连接 6/请求；in-memory 状态不跨 eviction/hibernation 保留 | DO limits FAQ + in-memory-state 文档 | 单实例会串行化 CPU（分片是扩展手段，§5.4）；“DO 零状态”设计的依据之一 |
| 9 | Cache API 在 DO 内 | 官方文档未明确（2021 社区证据：技术可用但有 workers.dev zone 隔离问题，现行文档无表述） | 文档缺位 + 社区 | **推荐方案不依赖此问题**：订阅缓存留在 Worker（已验证可用） |
| 10 | Smart Placement | `placement.mode = "smart"`；Free 可用性文档未写明 | Workers placement 页 | 可选优化，M4 验证后决定 |
| 11 | DO RPC 计费 | 每次 stub 方法调用 = 1 个 RPC session = 1 个 DO 请求 | DO pricing 脚注 1 | 每次渲染 = 1 DO 请求，计入 DO 日配额 |
| 12 | DO 出站 body | fetch 出站请求体默认 ≤ 100 MiB | DO limits 页 | 不影响（方案一 DO 无出站） |

## 3. 现状管线 CPU 热点分析

`worker/src/core/convert.ts` 的 `buildSub` 链路（与 Go 版逐段对应）：

| 步骤 | 位置 | 类型 | 权重 |
| --- | --- | --- | --- |
| `parseConvertQuery`（base64 + JSON + 校验） | routes | CPU | 轻 |
| 模板解析：内置表查找 / URL 拉取（Cache API + 重试 + SSRF） | buildSub 第 1 步前半 | I/O + 轻 CPU | 轻–中 |
| `parseYAMLDocument(templateBytes)` | buildSub 第 1 步后半 | CPU | **重**（默认 CLASH 路径为 427 KB 模板；外部用户模板同量级时更甚） |
| 订阅拉取（缓存 + 重试 + SSRF 守卫） | `infra/cache.ts` + `infra/http.ts` | I/O | CPU 轻 |
| `parseSubscriptionProxies`（Clash YAML→URI 正则→Base64 回退链；10 协议 parser） | convert.ts | CPU | **重**（随节点数线性） |
| `dedupeProxies`（每节点 `marshalProxyKey` YAML 序列化做键） | convert.ts | CPU | 中–重（O(N) 序列化） |
| 国家分组 + 排序（`country.ts`/`generated-config.ts`） | convert.ts | CPU | 中 |
| 模板树 patch + 最终 `stringify`（`yaml-patch.ts`） | convert.ts | CPU | **重**（O(输出体积)） |

结论：热点集中在**模板解析、节点解析、输出去重与序列化**三块，且全部是纯计算——现有 `CoreDeps` 依赖注入（`loadSubscription`/`fetchSubscriptionUserInfo`）已经把 I/O 与领域逻辑切开，这正是 Worker/DO 的天然拆分缝，不需要重写管线内部逻辑。

## 4. 方案对比

### 方案一（推荐，已确认 2026-12-15）：Render DO——Worker 保留 I/O，DO 做纯计算渲染

Worker 继续承担路由、静态资产、D1、模板/订阅拉取（含 Cache API 缓存、重试、SSRF）、userinfo HEAD；把“已备好输入的渲染”交给 DO：

- `buildSub` 拆为两段：`loadInputs`（Worker 侧 I/O：解析模板文本 + 预取全部订阅文本）与 `renderSub`（DO 侧纯 CPU：解析→过滤去重→分组→patch→序列化）；
- 旧入口 `buildSub` 保留为 `loadInputs + renderSub` 的组合包装 → **现有 158 个测试与调用点零改动**。

### 方案二：全量 DO 应用——Worker 变薄代理，DO 跑整个 Hono 应用

Worker fetch handler 把所有 API 请求转发给 DO；DO 内运行现有 `createApp()`（含 D1 绑定）；Worker 只服务静态资产与日志。

- 优点：管线零拆分、单一代码路径；Worker 改动最小。
- 缺点：**订阅缓存问题必须在 DO 内解决**——Cache API 在 DO 内可用性无官方文档（事实 #9）；若改用 DO 存储做缓存，要自己管 TTL（无自动过期）、面对键+值 ≤ 8 MB 与 Free 账户 5 GB（FAQ 又称 1 GB）的存储限制，且 in-memory 缓存不跨 hibernation/eviction 保留（事实 #8），等于新写一套缓存原语并承担其风险；D1 也随迁（DO→D1 跨地域往返，低频可接受但无收益）。

### 方案三（基线）：维持 Workers Paid

2026-07 已决策项。Paid 默认 30 s CPU，管线本就能跑；本方案的收益仅剩“Free 化”本身。列在此处作为实施或生产验证出现平台问题时的回退基线。

### 对比总结

| 维度 | 方案一 Render DO | 方案二 全量 DO | 方案三 维持 Paid |
| --- | --- | --- | --- |
| 管线代码改动 | 拆分 `buildSub`（小，CoreDeps 现成缝） | 零 | 零 |
| 订阅缓存 | **不动**（Worker Cache API，已验证） | 需 DO 内新缓存（存储/TTL/限额风险） | 不动 |
| DO 状态 | 零状态（无存储、可 hibernation、可分片） | 轻状态（缓存）或零（若 DO 内无缓存） | — |
| 新平台原语 | 无（仅 DO 绑定） | DO + （可能）DO 存储缓存 | 无 |
| SSRF/重试/出站守卫 | 集中 Worker 一处，安全面不分裂 | 移入 DO（行为不变但面分裂） | 集中一处 |
| 可测试性 | `renderSub` 纯函数，vitest 直测 | DO 壳难单测，靠 wrangler dev | 不变 |
| Free 计划可行 | 是（DO CPU > Worker 已确认） | 是 | 否（目标即 Free） |
| 扩展性 | DO 无状态 → 随时按订阅 URL 分片 | 缓存随实例分片，复杂 | — |

**选方案一的理由**：它把“DO 内缓存怎么办”这个最大的未知数（事实 #9 无文档、#7 存储限额文档互相矛盾）直接从问题集中移除——缓存留在已被生产冒烟验证过的 Worker Cache API 上（总计划 §4.8 容差 #5 踩过的坑不重复踩）；DO 退化为纯函数，零状态、零 I/O、零新原语，测试与扩展都最简。代价是 `buildSub` 的小拆分与 Worker→DO 的输入文本传递（§5.5 容差）。

**选方案二的条件**：若更看重“管线零改动、单一代码路径”，且愿意接受 DO 内缓存的重做与限额风险（或另行证实 DO 内 Cache API 可用），再考虑。

## 5. 方案一详细设计

### 5.1 架构总览

```mermaid
flowchart TD
    U["客户端 / Clash"] -->|"静态资源"| A["Static Assets（不变）"]
    U -->|"/convert/:config · /s/:id · /short"| W
    subgraph WK["Worker（Free，CPU 目标低于 10 ms）"]
        W["路由 + 日志（Hono，不变）"]
        W --> Q["parseConvertQuery · D1 短链 CRUD（不变）"]
        W --> IO["I/O 层（不变）：模板解析 · 订阅预取 · Cache API 缓存 · 重试 · SSRF 守卫 · userinfo HEAD"]
    end
    IO -->|"RenderRequest：模板文本 + 订阅文本 + 配置"| D
    subgraph DOBJ["RenderDO（Free，CPU 默认 30 s，墙钟无硬限制）"]
        D["render RPC（纯计算：零 I/O、零状态）"]
        D --> P["模板 YAML 解析 → 节点解析/去重/过滤 → 国家分组 → 模板 patch → stringify"]
    end
    D -->|"RenderResult：YAML 文本 或 错误信息"| W
    W --> R["组装 Response（状态码与文案契约留在路由层）"]
```

要点：

- DO 无出站 fetch、无存储、无全局状态 → hibernation/eviction 无副作用，冷启动仅构造一个空壳。
- 所有网络出站（订阅、模板、userinfo）与 SSRF/重试/缓存语义全部留在 Worker，与现状一致。
- 静态资产、D1、短链 CRUD、400/401 错误路径全部留在 Worker，行为零变化。

### 5.2 模块改动清单

```
worker/src/
  do/
    types.ts        # 新增：RenderRequest / RenderResult / RenderFn + 绑定最小结构类型
    client.ts       # 新增：createRenderClient（RENDER_DO 绑定 → 单实例 stub.render）
    render.ts       # 新增：RenderDO 类（薄壳：render 方法 → renderSub + marshal）
  core/
    convert.ts      # 拆分：loadInputs（Worker 侧 I/O）+ renderSub（纯 CPU）；
                    #       buildSub 保留为组合包装（测试零改动）
  routes/
    render.ts       # 新增：renderSubscriptionResponse（/convert 与 /s 共用的响应组装）
    convert.ts      # /convert/:config：parse → renderSubscriptionResponse
    short-link.ts   # /s/:id：D1 取配置 → renderSubscriptionResponse；其余 CRUD 不变
  infra/
    config.ts       # WorkerEnv 增 RENDER_DO 绑定（其余 infra 不变）
  context.ts        # AppContext 成功分支增 render: RenderFn
  index.ts          # 导出 RenderDO（DO 类必须从入口模块导出）；中间件建 render 客户端
worker/wrangler.jsonc   # 增 durable_objects 绑定 + DO class migration（new_sqlite_classes）
```

Go 版代码不受影响（本计划只动 `worker/`）。

### 5.3 RPC 契约

```ts
// src/do/types.ts
import type { ConvertConfig } from '../core/model/convert-config';

/** Worker → DO：全部输入已备好（I/O 已在 Worker 完成）。 */
export interface RenderRequest {
  clashType: number;            // CLASH / CLASH_META
  config: ConvertConfig;        // 已解析的 query（含内联 proxies、rules 等）
  templateText: string;         // 已解析的模板文本（内置查找或 URL 拉取已完成）
  subscriptionTexts: string[];  // 订阅体，与 config.subscriptions 一一对应
}

/** DO → Worker：成功返回 YAML 文本；失败返回错误信息，由路由层决定文案格式。 */
export type RenderResult =
  | { ok: true; body: string }
  | { ok: false; kind: 'build' | 'marshal'; message: string };
```

错误映射（HTTP 契约留在路由层，与现状逐字一致）：

| DO 返回 | 路由处理 | 对应现状 |
| --- | --- | --- |
| `{ ok: false, kind: 'build' }` | `textResponse(500, message)` | buildSub 抛错 → 500 + 错误文案 |
| `{ ok: false, kind: 'marshal' }` | `textResponse(500, 'YAML序列化失败: ' + message)` | marshal 抛错 → 500 + 前缀文案 |
| （400：`parseConvertQuery` 失败；D1 错误；401 密码错误） | 不进 DO，留在 Worker 路由层 | 与现状一致 |

### 5.4 关键设计点

1. **`buildSub` 拆分**（`core/convert.ts`）：
   - `loadInputs(query, template, cacheExpire, retryTimes, deps): Promise<LoadedInputs>`——复刻现 buildSub 第 1 步的模板解析（`query.template` 优先、`http` 前缀走 `deps.loadSubscription`、否则 `goUnescape` + `loadTemplate`，含 `newTemplateLoadError` 包装与 debug 日志），再按 `query.subscriptions` 顺序逐个 `deps.loadSubscription` 预取订阅文本（首个失败即抛，与现状一致）。`subscriptionTexts[i]` 与 `query.subscriptions[i]` 对齐；`subName`（URL `#` 后缀）由 `renderSub` 从同一 URL 派生，逻辑不变。实际签名不带 `clashType`（加载阶段不需要它）。
   - `renderSub(clashType, query, inputs, deps?): BuiltSub`——纯 CPU：模板 `parseYAMLDocument` → overlay 提取 → `parseSubscriptionProxies`（对每个预取文本）+ 内联 `query.proxies` 解析 → 标准化 → 国家分组 → 合并 → 规则 patch → 写回模板树。`deps` 仅需 `debug`（`RenderDeps`）。`subscriptionTexts` 与 `subscriptions` 数量不符时显式报错（Worker↔DO 边界契约）。
   - `buildSub(...)` 保留原签名，实现改为 `loadInputs` + `renderSub` 组合 → `test/core/convert.test.ts` 等现有测试零改动。
2. **DO ID 策略**：默认单实例 `idFromName('sub2clash-render')`——实现最简，缓存（在 Worker）不受影响。扩展手段（暂不实施）：按 `sha224Hex(query.subscriptions?.[0] ?? '')` 分片，把 CPU 分散到多实例；代价是实例分布到不同 colo、渲染延迟不再均一。DO 软上限 1000 rps，个人量级远不及。
3. **nodeList 分支**：DO 内完成（`renderSub` 返回 `BuiltSub` 后按 `config.nodeList` 选择 `marshalNodeListYAML`/`marshalYAML`），Worker 只透传 body。
4. **userinfo HEAD**：留在 Worker、仍在渲染成功之后执行（渲染失败则不发 HEAD；不提前并发，避免错误路径多打出站请求）。
5. **日志**：`infra/logger.ts` 基于 console，两种运行时通用；DO 构造器从 `env` 建 logger（`SUB2CLASH_LOG_LEVEL` 同一份配置），`renderSub` 的 debug 日志经 DO logger 输出到 Workers Logs。
6. **wrangler.jsonc**：

```jsonc
{
  // ...现有配置不变...
  "durable_objects": {
    "bindings": [{ "name": "RENDER_DO", "class_name": "RenderDO" }]
  },
  "migrations": [{ "tag": "v1-render-do", "new_sqlite_classes": ["RenderDO"] }]
}
```

   注意：顶层 `migrations` 是 DO class 迁移配置，与 `d1_databases[].migrations_dir`（D1 SQL 迁移，`worker/migrations/`）是两回事。**必须用 `new_sqlite_classes` 而非 `new_classes`**（实现时核实）：`new_classes` 创建 legacy KV 后端命名空间，而 Free 计划只提供 SQLite 后端 DO（wrangler 会以 `free_tier_requires_sqlite` 类错误拒绝）。`limits.cpu_ms` 默认 30 s 已够用，不显式设置。
   **DO 类必须 `extends` `cloudflare:workers` 的 `DurableObject` 基类**（2026-12-15 线上部署实测纠正）：不继承时本地 `wrangler dev`/miniflare 能跑，但线上 RPC 调用报 `The receiving Durable Object does not support RPC, because its class was not declared with 'extends DurableObject'`。vitest（node 环境）无此模块，由 `vitest.config.ts` 的 `resolve.alias` 指向 `test/stubs/cloudflare-workers.ts`（空基类替身；类型检查仍用 `@cloudflare/workers-types` 真实声明）。
   `wrangler` 同时支持更声明式的 `exports` 字段（`{ "RenderDO": { "type": "durable-object", "storage": "sqlite" } }`，与 `migrations` 互斥）；本实现沿用 `migrations` 路径。
7. **Smart Placement**（可选）：`placement: { mode: "smart" }` 可把 Worker 摆到 DO 附近，减少 Worker↔DO 一跳；Free 可用性文档未写明，M4 验证后再决定。本应用（Clash 客户端偶发拉配置）对延迟不敏感，默认不加。
8. **类型**：未跑 `cf-typegen`——workers-types 版本差异大，沿用仓内 `CacheLike` 做法，在 `do/types.ts` 自建最小结构类型（`RenderNamespaceLike` / `RenderStubLike`），`WorkerEnv.RENDER_DO` 用它；无需生成文件。

### 5.5 等价性与新增容差

- 管线内部逻辑一行不改 → 总计划 §4.8 的 12 条容差全部原样保留。
- **新增容差 13（错误时序与优先级）**：
  - 多订阅：现状是“加载订阅 1→解析 1→加载订阅 2→解析 2”交错；拆分后为“全部加载→全部解析”。仅当“前一个订阅解析失败、后一个订阅加载也失败”时错误优先级不同（旧报解析错、新报加载错）。
  - 模板解析 vs 订阅加载：拆分后所有 I/O 错误先于纯计算错误（模板 `parseYAMLDocument` 在 DO）；两者同时失败时旧报 `TEMPLATE_PARSE_FAILED`、新报 `SUBSCRIPTION_LOAD_FAILED`。
  - marshal 与 HEAD 顺序：旧为 build → HEAD → marshal；新为 build+marshal（DO）→ HEAD。仅影响 marshal 失败路径（旧会多发一次 HEAD，但两者都返回 500 “YAML序列化失败: …”）。
  以上均为多故障/极端组合，前端只展示文案，无功能影响。
- **新增容差 14（大订阅 RPC 负载）**：订阅文本经 Worker→DO RPC 传递（结构化克隆），序列化 CPU 计入 Worker、两侧各持一份内存（各 128 MB 限额）。典型订阅几十–几百 KB 可忽略（M4 实测）；MB 级极端订阅需观测 Worker CPU——若成为问题，切换方案二（DO 自取）或分片缓解。

## 6. 测试与 parity 策略

| 层 | 手段 | 说明 |
| --- | --- | --- |
| 领域逻辑 | 现有 vitest 测试（拆分前 190 个） | `buildSub` 包装保证零改动；新增 `loadInputs`（URL 模板/内置模板/两种加载失败）与 `renderSub`（与 buildSub 逐字一致/模板解析失败/文本数量不匹配）单测 |
| 路由 | routes.test.ts | env 注入假 `RENDER_DO` 绑定：默认把 `stub.render` 直接在进程内接到真 `RenderDO`（同时验证接线与真实渲染）；错误映射用固定返回值的假 stub |
| DO 壳 | `test/do/render.test.ts` | RenderDO 继承 `cloudflare:workers` 的 `DurableObject`（RPC 必需），vitest 通过 `resolve.alias` 用空基类替身；可直测：成功 YAML、nodeList、build 错误不抛异常、日志级别构造 |
| 本地全链路 | `scripts/smoke.mjs`（未改） | wrangler dev + 本地 D1 + 沙盒 DO 全程跑通；二次请求缓存命中（缓存在 Worker，行为未变） |
| 平台行为 | M4 生产验证 | wrangler dev（miniflare）不执行 CPU 限额/配额；DO CPU > Worker 已确认（事实 #3/#4），此类行为由 M4 生产观测兜底 |

## 7. 里程碑

| 里程碑 | 内容 | 验收标准 | 估时 | 状态 |
| --- | --- | --- | --- | --- |
| M1 管线拆分 | `core/convert.ts` 拆 `loadInputs`/`renderSub`，`buildSub` 改组合包装；补直接单测 | 现有测试全绿；新单测绿；`pnpm typecheck` 过 | 1 天 | ✅ |
| M2 DO 接线 | `do/types.ts` + `do/client.ts` + `do/render.ts`；`/convert/:config` 与 `/s/:id` 改走 RPC；`routes/render.ts` 公共响应组装；wrangler.jsonc 绑定 + migration；路由测试注入假绑定 | `pnpm test` 全绿；`wrangler dev` 本地全链路跑通（含 DO） | 1 天 | ✅ |
| M3 本地验证 | `smoke.mjs` 全流程 + 缓存命中验证 + 错误路径文案抽查 | 冒烟全过；二次请求缓存命中（52ms）；400/401/500 文案与现状逐字一致 | 0.5 天 | ✅ |
| M4 部署验证 | 部署到 Free 账户；生产全链路验证；观测 DO 配额/耗时；更新文档（本文件 §2/§9、总计划 §5 决策点与 runbook 增补 DO 章节）；决定 Smart Placement | §7.1 清单全过；DO 日配额观测一周无超限风险；文档一致 | 0.5–1 天 | 🔶 已部署（2026-12-15，线上冒烟通过）；配额观测与总计划文档待办 |

合计约 **3–4 天**。平台限额前提已确认（事实 #3/#4），无探测闸门；生产验证若出现 CPU 超限/配额错误 → 回退方案三（Paid）。

### 7.1 M4 生产验证清单

1. 静态首页与 assets 正常（不经 DO）。
2. `GET /convert/:config`：单订阅 YAML + `subscription-userinfo` 头透传；多订阅合并；`nodeList` 模式；`refresh=true` 绕过缓存。
3. 短链全流程：POST → GET /s/:id → PUT → GET /short/:id → DELETE；错误密码 401 文案逐字一致。
4. 错误路径：非法 base64（400）、订阅加载失败（500 文案）、模板解析失败（500 文案）。
5. 缓存：同一订阅第二次请求明显加速（Worker Cache API 命中，与现状一致）。
6. 大订阅（如有真实样本）：记录 Worker 延迟与 DO 耗时；确认 Worker CPU 未逼近 10 ms。
7. DO 指标：请求数/天（配额 100k）、duration（配额 13k GB-s/天）、错误率；观测一周。

## 8. 风险登记

| 风险 | 等级 | 缓解 |
| --- | --- | --- |
| DO CPU 限额政策变化 / 文档矛盾复现（FAQ vs limits 表，含 open issue #35901） | 低 | 已决议（2026-12-15）：DO CPU > Worker，limits 表默认 30 s 为准；生产若现 CPU 超限错误 → 回退方案三（Paid）或申请提额 |
| Free 配额（DO 100k 请求/天 + 13k GB-s/天；Workers 100k 请求/天） | 低 | 个人量级远低于配额；M4 起观测；超限表现为操作报错、次日 00:00 UTC 重置 |
| 单 DO 实例 CPU 串行化（大渲染阻塞小渲染） | 低 | 单线程但渲染均为亚秒级；需要时按订阅 URL 分片（§5.4.2）；软上限 1000 rps 远不及 |
| Worker↔DO 增加一跳网络延迟 | 低 | 本应用延迟不敏感；可选 Smart Placement（M4 验证 Free 可用性） |
| 大订阅 RPC 负载（序列化 CPU + 双侧内存） | 中 | 典型订阅可忽略；M4 实测极端样本；必要时转方案二或分片（容差 #14） |
| 多订阅错误时序变化 | 低 | 容差 #13 落档；前端仅展示文案 |
| miniflare（wrangler dev）与生产 DO 行为差异 | 低 | 限额/配额类行为只在 M4 真实环境验证 |
| DO 内 Cache API 可用性未知 | — | 方案一不依赖（缓存留 Worker）；仅影响方案二取舍 |
| 实施中同一问题三种办法都失败 | — | 按约定（含总计划 §6 同款条款）停下来向人类求助，不无限重试 |

## 9. 决策点（状态截至 2026-12-15）

| # | 决策 | 状态 | 备注 |
| --- | --- | --- | --- |
| 1 | 目标：Free 计划 | 按 Free 推进 | 本需求即 Free 化（2026-12-15）；2026-07-14 曾决策 Workers Paid（总计划 §5.1）——若账户实际维持 Paid，CPU 非约束，本计划为可选 |
| 2 | 方案一 vs 方案二 | ✅ **方案一** | 2026-12-15 FactrueSolin 赞成；理由见 §4 |
| 3 | DO 单实例 vs 分片 | 单实例 | 分片留作扩展手段 |
| 4 | Smart Placement 开关 | 不加 | M4 验证 Free 可用性后再定 |
| 5 | 探测实验 | ✅ **取消** | 2026-12-15 FactrueSolin：不需要做实验；DO CPU > Worker 按已确认事实处理 |
| 6 | 生产验证失败时的去向 | 回退 Paid | 或届时求助人类讨论其他选项 |

## 10. 回滚预案

- 部署级：`wrangler deployments list` + 回退上一版本（DO 绑定随版本一并回退）；或代码回退后重新 `wrangler deploy`。
- 数据：D1 短链数据与本迁移无关，不受影响。
- 双轨期：若 Go 版仍在双轨期（总计划 M4 未收尾），极端情况下可切回 Go 版部署。
- DO 资源清理：回滚后如需彻底移除 DO class，追加一条清空 `new_sqlite_classes` 的 migration；不删除也无副作用（Free 配额 100 classes/账户）。

## 11. 实现记录（M1–M4，2026-12-15）

**验证证据**：

- `pnpm typecheck`：通过。
- `pnpm test`：18 文件 206 个测试全绿（拆分前 190 个：+8 个 loadInputs/renderSub 单测、+4 个 RenderDO 壳测试、+4 个 Worker→DO 边界测试）。
- `wrangler dev`（workerd/miniflare 4.171.0，本地 D1 + 本地 DO）+ `scripts/smoke.mjs`：全流程通过——静态首页 200；短链 CRUD；`GET /s/:id` 经 RenderDO 输出 370,879 字节 YAML（节点/国家组/模板字段均在）；二次请求 52ms（Worker Cache API 命中）；手动抽查 `/convert`：正常 200、`nodeList` 仅 proxies、坏模板 500 `TEMPLATE_LOAD_FAILED`、坏 base64 config 400。
- `wrangler dev` 启动输出确认 `env.RENDER_DO (RenderDO) → Durable Object (local)` 绑定生效；无警告/错误。

**实现时发现/决定的点**（均已回写上文）：

1. wrangler 的 `migrations` 必须用 `new_sqlite_classes`（非 `new_classes`）才能在 Free 上创建 DO（§5.4.6）；`wrangler` 同时支持新的声明式 `exports` 字段，未采用。
2. `RenderDO` 最初写成不继承 `DurableObject` 的普通类（vitest 可直测），现已改为 `extends DurableObject<WorkerEnv>`（线上 RPC 必需，见 §5.4.6）；vitest 用 `resolve.alias` 替身保持可直测。
3. 将 `/convert` 与 `/s/:id` 的渲染尾部组装合并到 `routes/render.ts`（原先两处逐行重复，拆出 loadInputs/render 后会变成四份重复）。（纯重构，行为不变）
4. 订阅文本约定为 `query.subscriptions` 同长同序；`renderSub` 对数量不匹配显式报错（Worker↔DO 边界契约）。
5. 未跑 `cf-typegen`（自建最小结构类型，同 `CacheLike`）；`limits.cpu_ms` 不需设置。
6. 测试注意：按 Go 版既有行为，纯文本 URI 订阅不被前缀正则匹配（前缀自带 `://`），会落到 base64 分支失败；测试订阅体必须用 base64（同 routes.test）。已按此对齐，未改行为。

**未完成**：总计划文档（§5 决策点与 runbook 增补 DO 章节）；DO 配额与耗时的长期观测。

### 11.1 线上部署记录（2026-12-15）

- `worker/wrangler.jsonc` 的 `database_id` 填入线上库 `sub2clash`（`6708b71e-fd3d-4f4d-9287-d21baf4831a9`；线上 D1 已有 `0001_init.sql` 迁移，无需再跑）。
- `wrangler deploy` → `https://sub2clash.actrue.workers.dev`（版本 `550dd55a`，Worker 启动 2ms，上传 1006 KiB / gzip 161 KiB）。部署时 Cloudflare 提示 `workers_dev` 未在配置中而默认开启，同时默认开启 Preview URLs（目前保持默认）。
- 首次部署暴露一个**本地无法复现的差异**：不继承 `DurableObject` 的普通类 DO 在 miniflare/wrangler dev 下能跑 RPC，但线上报 `does not support RPC…`（`/convert` 500）。修复：`RenderDO extends DurableObject<WorkerEnv>`（`super(ctx, env)`）+ vitest alias 替身；重新部署后正常。上线后首次请求需等版本切换完成（旧实例短暂仍响应 500）。
- 线上冒烟（curl，经本机代理）：`GET /` 200 html；`GET /convert` 200 且 446,886 字节（经 RenderDO）；`nodeList` 200 仅 proxies；坏模板 500 `TEMPLATE_LOAD_FAILED`；坏 config 400；短链 POST → GET `/s/:id`（D1 + DO，446,880 字节）→ DELETE 200 → 删除后 401；测试短链已清理。
