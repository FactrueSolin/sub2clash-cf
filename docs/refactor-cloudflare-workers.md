# sub2clash 迁移 Cloudflare Workers 重构计划

> 状态：**实现完成，本地验证通过**（M0–M2 完成；M3 本地冒烟通过，待部署；M4 未开始）
> 日期：2026-07-14（计划定稿）/ 2026-07-14（实现落地）
>
> 实现概要（详见 §4.8 容差清单）：
> - `worker/`：TypeScript Worker（Hono + eemeli/yaml + D1 + Cache API），158 个测试全绿，typecheck 通过
> - Go 测试全部移植为 vitest：解析器 93 例、转换管线 7 例（sub_test.go）、路由契约 21 例（route_test.go 状态码矩阵）、工具层 37 例
> - `wrangler dev` 本地全链路验证：静态首页、短链 CRUD（真实本地 D1）、真实模板拉取 + Cache API 命中（24s → 62ms）
> - 待办：`wrangler deploy`（需 CF 凭据，见 §4.7 runbook）；双轨期 E2E 字节 diff（需有 Go 的机器录 golden）
>
> 决策记录：
> - 2026-07-14 FactrueSolin：倾向 TypeScript 完全重写 → **确定走方案 A**（B/C 保留为对比记录）
> - 2026-07-14 FactrueSolin：CF Workers 已是付费计划 → CPU 时间不是约束
> - 2026-07-14 FactrueSolin：短链存储 → **确定 D1**（SQLite 语义完整保留：强一致 + 原子主键，见 §4.4）
> - 软默认（有异议即改，不阻塞开工）：双轨对照期=保留（§5.2）；`RequestMaxFileSize`=移除；`last_request_time`=保留；仓库形态=M4 再定

## 1. 现状盘点

### 1.1 代码结构（Go，约 5500 行，含测试与数据）

| 模块 | 内容 | 规模 | 迁移性质 |
| --- | --- | --- | --- |
| `parser/` | 10 种协议解析器（ss/ssr/vmess/vless/trojan/hysteria/hysteria2/socks5/anytls/tuic）+ 注册表 | ~1000 行 | 纯逻辑，逐文件移植 |
| `model/proxy/` | 各协议 YAML 结构体 + `Proxy` 统一 Marshal/Unmarshal | ~560 行 | 纯逻辑，需对齐 `yaml.v3` tag 语义（inline/omitempty/自定义 `IntOrString`） |
| `common/sub.go` + `yaml_patch.go` + `proxy.go` + `rule.go` + `template.go` | 转换核心：模板 YAML 树加载 → overlay 提取 → 节点过滤/去重/重命名 → 国家分组 → 字段级 patch 回写 | ~1400 行 | 纯逻辑，但依赖 `yaml.Node` 操作，是移植难点 |
| `model/country_code_map.go` | 国家代码/中文名/ISO/英文名映射数据 | ~1000 行 | 数据迁移（机械转换） |
| `server/` | 6 个路由：`GET /convert/:config`、`GET /s/:id`、`POST/PUT/DELETE /short`、`GET /short/:id`；gin 中间件；`go:embed` 内嵌前端 | ~400 行 | 用 Workers fetch handler 重写 |
| `server/frontend/` | **已经是 TypeScript**（Lit + Vite + Tailwind 4 + daisyui） | - | 原样复用，改为 Static Assets 托管 |
| `common/database/` | gorm + SQLite（`glebarez/sqlite`），仅存短链 `ShortLink` 一张表 | ~80 行 | **必须替换**（Workers 无文件系统） |
| `config/`、`logger/` | viper 配置文件 + zap/lumberjack 文件日志 | ~130 行 | **必须替换**（env + console） |

### 1.2 与平台强耦合、Workers 上不可用的点

1. **文件缓存**：`common/sub.go` 用 `subs/` 目录 + sha256 文件名 + mtime 做订阅缓存（`fileLock` 互斥）。
2. **SQLite**：短链存 `data/sub2clash.db`（gorm AutoMigrate）。
3. **viper 配置文件**：`config.yaml`/`config.json` 多路径搜索。
4. **lumberjack**：日志按大小切文件。
5. **本地模板目录**：`templates/` 下按名加载内置模板。
6. **resty**：HTTP 客户端（需换成 fetch + 重试包装）。
7. **监听端口**：gin `r.Run(addr)`，Workers 是 fetch 事件模型，没有 listener。

### 1.3 有利条件

- **`mihomo` 是死依赖，不存在“迁移到 Workers”的问题**，证据有三：① 递归提取全仓库 `*.go` 的全部 import 路径，只有 gin / glebarez-sqlite / viper / zap / x-text / yaml.v3 / lumberjack / gorm / resty，没有 mihomo；② `.go` 文件中出现的 "mihomo / MetaCubeX" 字样全部是注释——`model/proxy/*.go` 头部注明结构体抄自 mihomo 的 `adapter/outbound/*.go`，`parser/hysteria2.go` 注释说明 `ports` 字段兼容 mihomo 命名；③ `go.mod` 把它列为直接依赖属于陈旧残留，`go mod tidy` 即可移除（连带砍掉几十个 indirect 依赖；可用 `go mod why -m github.com/metacubex/mihomo` 复核，需 Go 环境——本开发机未装 Go，此步在有 Go 的机器或 CI 执行）。**真正要移植的是那些手抄的 YAML 结构定义**——它们只是数据形状，转成 TS 类型即可；转换管线基于 YAML 节点 patch，用户模板里的 mihomo 专有字段会被原样保留，全程不需要 mihomo 运行时。
- **两个死配置顺手清理**：`RequestMaxFileSize` 只在配置结构里定义、代码从未引用；`mihomo` 依赖如上。TS 版建议直接不携带。
- **内置模板未使用 YAML anchor**（已核实 `templates/*.yaml` 无 `&`/`*` 别名语法），YAML 库在 anchor/merge 上的语义差异对内置模板无影响；用户外部模板若含 anchor，Go/TS 两侧都原生支持，低风险。
- **没有 goroutine 并发**：全仓库只有两处 `sync.RWMutex`（文件锁、解析器注册表锁），没有 `go func`。天然契合 Workers 单线程 isolate 模型。
- **业务逻辑集中**：转换链路全部收敛在 `common/` 包内，HTTP 层很薄。
- **前端已是 TS**：不存在前端重写问题。
- **已有测试基线**：`common/sub_test.go`（478 行）、`server/route_test.go`、`test/yaml_test.go`、`test/parser/`，可作为 TS 版的 parity 基准。

## 2. Cloudflare Workers 平台事实（2026-07 核实）

| 项目 | Free | Paid（$5/月） | 对本项目的影响 |
| --- | --- | --- | --- |
| CPU 时间/请求 | **10 ms** | 默认 30 s，可配至 5 min | CPU 只计实际计算、不计 fetch 等待。中小订阅（几十~几百 KB）解析在几 ms 量级；几 MB 级订阅才可能触及 10 ms（仅 Free 会紧）。**已确认 Paid 计划（2026-07-14）→ CPU 非约束**；M3 基准仅作部署文档记录 |
| 内存 | 128 MB | 128 MB | 订阅通常 < 几 MB，够用；超大订阅需观测 |
| Worker 体积 | 64 MiB | 64 MiB | 决定 Go→WASM 路线的可行性边界 |
| 子请求 | 50/请求 | 10,000/请求 | 多订阅合并场景 Free 不够 |
| 静态资产 | 20,000 文件/版本 | 100,000 | 前端托管没问题 |
| 文件系统/SQLite/监听端口 | 无 | 无 | 缓存、短链存储必须换平台原语 |

其他关键事实：

- **WASI 在 Workers 上是 experimental**，只实现了部分 syscall（官方文档原话）。
- **没有官方 Go runtime**。社区方案 `workers-go`（codeberg.org/darckfast/workers-go，syumai/workers 的 fork）通过 `GOOS=js GOARCH=wasm` 运行 Go，提供 fetch/KV/D1/Cache/R2/DO 绑定；官方建议用 `net/http`/`httprouter` 控制体积（基准：net/http ~10 MB、fiber ~15.6 MB wasm），项目锁定 Go 1.24（更新的 Go 二进制显著更大）。
- **静态前端**：Workers Static Assets 原生托管，无需 `go:embed`。
- **Cache API TTL 语义**（已核实官方文档）：`cache.put()` 遵循响应上的 `Cache-Control`，可写 `max-age=<cache_expire>` 实现任意 TTL（无 KV 的 60 s 下限）；缓存按数据中心本地化、不全球复制；带 `Set-Cookie` 的响应不入缓存（存储前删掉头即可）；`cache.put` 对超大/不可缓存响应会报错，需按“仅缓存、失败不阻断请求”处理。
- **短链存储候选**：KV（最简单，TTL 最小 60 s、最终一致）/ D1（SQL，与现有 gorm 查询语义最接近）/ Durable Objects SQL（过度设计）。
- **订阅缓存候选**：Cache API（边缘缓存，跨 PoP 共享，TTL 灵活）/ KV。
- **Containers**（public beta，Paid）：可直接跑现有 `Containerfile` 镜像，由薄 Worker/DO 路由转发——改动最小的第三方案。

## 3. 方案对比

### 方案 A：完全重写为 TypeScript（✅ 已确认，2026-07-14）

“node 体系”指 npm/TS 工具链；运行时是 workerd 而非 Node.js，纯 JS 的 npm 包都可用，但 `fs`、`child_process` 等 Node API 不可用（本项目恰好不需要）。

技术选型：

| 现有依赖 | Workers 对应物 |
| --- | --- |
| gin 路由 | Hono（Workers 生态事实标准，轻量）或原生 fetch handler（6 条路由其实够用） |
| `yaml.v3` Node 操作 | `yaml`（eemeli/yaml）的 Document/Node API——与 yaml.v3 同构（Document/Mapping/Sequence/Scalar 节点、注释保留），patch 逻辑可近乎直译 |
| resty + 重试 | 原生 `fetch` + 自写重试包装 |
| 文件缓存 | Cache API（key = sha256(url)，TTL = `cache_expire`） |
| gorm + SQLite | D1（已定，见 §4.4） |
| viper | `wrangler.jsonc` vars + secrets，保持 `SUB2CLASH_*` 环境变量兼容 |
| zap + lumberjack | `console.*` → Workers Logs（等级用 env 控制） |
| `golang.org/x/text` collate | `Intl.Collator('zh')`（workerd 带完整 ICU）；与 Go collate 结果可能有细微差异，只影响国家组排序展示 |
| `go:embed` 前端 | Static Assets |
| base64url | `atob`/`btoa` 或 Buffer |

工作量估算（领域逻辑约 2500 行 + 数据 1000 行）：

- parser 10 协议移植：1–2 天
- 转换管线 + YAML patch + 国家分组：2–3 天
- 国家映射数据机械转换：0.5 天
- 测试移植为 golden tests：1 天
- Worker 壳（路由/缓存/KV/静态资产/配置）：2–3 天
- 部署验证与 E2E 对比：1–2 天

合计约 **1.5–2 周**（可用子代理并行：parser 移植 / 转换管线 / 前端集成）。

优点：

1. 平台一等公民：体积、启动时间、性能、可观测性都最好。
2. 前后端统一一门语言，monorepo 后维护面最小。
3. 不依赖社区桥接层，Workers 生态演进（D1/KV/Queues/Assets）直接可用。
4. 现有 Go 测试全部转为 parity 基准，正确性有硬保障。

风险与缓解：

- **YAML 输出字节级差异**（eemelyaml 与 yaml.v3 的引号风格、anchor 处理不同）→ 先用 Go 版录制 golden fixtures，TS 版逐条 diff，建立可解释的容差清单。
- **正则语义差异**（Go RE2 vs JS RegExp）：用户自定义 `replace`/`remove` 正则；JS 能力是超集（支持 Go 没有的 lookahead 等），`$1` 捕获引用语义基本一致 → 移植测试用例覆盖。
- **排序差异**（Intl vs x/text）→ 只影响组顺序，golden 测试中标注容差。
- **Free 计划 CPU 不足** → 文档明确需要 Paid 计划；`cpu_ms` 按需调高。

### 方案 B：Go 编译到 WASM（workers-go）

保留 Go 领域逻辑（parser/common/yaml_patch 不动），通过 `workers-go` 跑在 Workers 上。

**关键问题：基础设施层的重写工作量与方案 A 完全相同。** 以下依赖在 js/wasm 下不可用或不可行，必须替换：

| 依赖 | 原因 | 替换为 |
| --- | --- | --- |
| gorm + `glebarez/sqlite`（modernc） | wasm 无文件系统；modernc sqlite 体积巨大 | D1/KV 绑定（gorm 整体移除） |
| viper | 无文件系统读配置 | env |
| zap + lumberjack | 无文件写入 | console |
| resty | 需换 `fetch.DefaultCFTransport` | workers-go fetch 绑定 |
| 文件缓存 | 无文件系统 | Cache API/KV 绑定 |
| gin | 可编译但体积大，官方基准未收录、建议 net/http/httprouter | 视体积决定去留 |

也就是说，方案 B 省下的是 ~2500 行领域逻辑的移植，代价是：

1. **体积风险**：当前依赖树（gin + viper + resty + x/text + yaml.v3，若再留 gorm 则爆炸）wasm 后估计 20–40 MB，逼近 64 MiB 上限；`wasm-opt` 后仍可能吃紧，且启动时间有 1 s 限制。
2. **社区依赖**：workers-go 是个人维护的 codeberg 项目，锁定 Go 1.24（本仓库 go.mod 是 1.25，Containerfile 用 1.27.3，存在版本张力）；错误无 source map，排障困难。
3. **官方立场**：Workers 对 WASI/WASM 的支持标注 experimental。
4. **收益上限低**：领域逻辑移植完成后，未来 Workers 新特性（如新绑定）仍要等桥接层跟进。

适用场景：只有当“必须保留 Go 领域逻辑”（例如近期计划引入 mihomo 内核能力、或团队完全不想碰 TS）时才值得选 B。

### 方案 C：Cloudflare Containers（兜底/过渡）

现有 `Containerfile` 几乎原样可用：构建镜像 → 薄 Worker/DO 路由到容器实例。

- 优点：改动最小，SQLite/文件系统/日志全部保留；适合先上云、后重构。
- 缺点：不是 serverless Worker——容器是按需启动的 VM，冷启动秒级，按实例计费，成本高于 Worker；实例重启后 SQLite 数据丢失（短链需外置存储或接受丢失）；产品仍在 beta。
- 定位：如果最终决定走 A/B，C 可以作为第一天的过渡部署；如果不追求“真 Workers”，C 是性价比最高的选项。

### 对比总结

| 维度 | A：TS 重写 | B：Go→WASM | C：Containers |
| --- | --- | --- | --- |
| 领域逻辑改动 | 全部移植（~2500 行） | 保留 | 不动 |
| 基础设施改动 | 重写（缓存/KV/env/日志） | **同样重写**（缓存/KV/env/日志/HTTP 客户端） | 几乎不动（短链存储除外） |
| 平台契合度 | 一等公民 | 社区桥接，experimental | 官方但重（VM 计费） |
| 体积/启动 | 最优 | 20–40 MB wasm，启动慢 | 无此问题 |
| 长期维护 | 最好 | 受限于桥接层 | 一般 |
| 估算工作量 | 1.5–2 周 | 1–1.5 周（但风险高） | 1–2 天 |
| 正确性保障 | Go 测试转 golden | 原样 | 原样 |

## 4. 方案 A 详细设计

> 方案选择理由见 §3 对比表；本节是实施设计。

### 4.1 架构总览

```mermaid
flowchart TD
    U["浏览器（Lit 前端）/ Clash 客户端"] -->|"Static Assets"| F["前端静态文件"]
    U -->|"fetch 请求"| R
    subgraph WR["Worker（workerd，单线程 isolate）"]
        R["路由层：Hono / fetch handler"] --> CONV["GET /convert/:config"]
        R --> SHORT["GET /s/:id · /short CRUD"]
        CONV --> CORE["core/：转换管线 + 10 协议 parser + YAML patch（纯 TS，无平台依赖，可单测）"]
        SHORT --> CORE
        SHORT --> STORE["infra/store：短链存储（D1）"]
        CORE --> CACHE["infra/cache：订阅缓存（Cache API，max-age=cache_expire）"]
        CORE --> HTTP["infra/http：fetch + 重试（拉订阅/模板/userinfo）"]
    end
```

要点：

- `core/` 完全无平台依赖（不 import KV/Cache/fetch），与 Go 版 `common/`+`parser/`+`model/` 一一对应，可在 vitest 下直接单测——这是 parity 测试能跑起来的前提。
- 平台差异全部收敛在 `infra/` 与 `routes/`。
- 单线程模型与 Go 版一致（Go 版本来就没有 goroutine 并发），无需处理并发语义差异。

### 4.2 目标结构与模块映射

```
/                       # monorepo 根（pnpm workspace）
  <现有 Go 代码>         # 双轨期保留，最终移除/归档
  worker/               # 新增：TS Worker
    src/
      index.ts          # fetch handler 入口
      middleware.ts     # 请求日志（替代 ZapLogger）
      routes/
        convert.ts      # GET /convert/:config
        short-link.ts   # GET /s/:id、POST/PUT/DELETE /short、GET /short/:id
      core/             # 领域逻辑（纯 TS，可单测，禁止 import 平台 API）
        utils/base64.ts
        model/          # proxy 类型、convert-config 校验、country 数据、clash type
        parser/         # 10 协议 + registry
        convert.ts      # BuildSub 管线（对应 common/sub.go）
        yaml-patch.ts   # 对应 common/yaml_patch.go
        country.ts      # GetContryName + AddProxy
        rules.ts        # prepend/append + MATCH 保尾
        template.ts     # 内置模板（构建期内联）+ overlay 提取
        generated-config.ts
      infra/
        cache.ts        # Cache API 订阅缓存
        store.ts        # KV（倾向）/ D1 短链存储
        config.ts       # env 配置（SUB2CLASH_* 兼容）
        logger.ts       # console + log_level
        http.ts         # fetch + 重试 + subscription-userinfo HEAD
    test/               # vitest：移植 Go 测试 + golden diff
    wrangler.jsonc
  server/frontend/      # 现有前端不动；构建产物 → Static Assets
```

| Go 源 | TS 目标 | 移植说明 |
| --- | --- | --- |
| `utils/base64.go` | `core/utils/base64.ts` | 补 padding + std/url-safe 两模式，保持严格解码语义 |
| `model/proxy/*.go` | `core/model/proxy/*.ts` | 类型定义 + 每协议 YAML 序列化/反序列化（见 4.3） |
| `model/convert_config.go` | `core/model/convert-config.ts` | 校验逻辑与错误文案逐字移植 |
| `model/clash.go` | `core/model/clash-type.ts` | Clash/Meta 支持类型集合（由 parser registry 派生） |
| `model/country_code_map.go` | `core/model/country-data.ts` | 脚本机械转换（~1000 行数据） |
| `model/short_link.go` | `infra/store.ts` 内类型 | KV/D1 记录结构 |
| `parser/*.go`（11 文件） | `core/parser/*.ts` | 逐文件直译；`sync.RWMutex` 注册表 → 普通 `Map`（无并发） |
| `common/sub.go` | `core/convert.ts` | BuildSub 管线直译（三层结构：templateDoc / generatedConfig / Proxy） |
| `common/yaml_patch.go` | `core/yaml-patch.ts` | eemeli Document/Node 等价操作（见 4.3） |
| `common/proxy.go` | `core/country.ts` | GetContryName + AddProxy 国家分组 |
| `common/rule.go` | `core/rules.ts` | 规则 prepend/append、MATCH 保尾 |
| `common/template.go` | `core/template.ts` | `templates/` 目录读取 → 构建期内联字符串表；保留路径穿越防护（拒绝 `..`） |
| `common/generated_config.go` | `core/generated-config.ts` | 最小叠加模型 + 排序（静态排序表 + Intl.Collator 兜底） |
| `common/request.go`（resty） | `infra/http.ts` | fetch + 重试（resty 语义移植时核对） |
| `common/database/*`（gorm+SQLite） | `infra/store.ts` | D1（已定），见 §4.4 |
| `config/config.go`（viper） | `infra/config.ts` | 仅 env；`SUB2CLASH_*` 命名兼容；`address`/`request_max_file_size` 移除 |
| `logger/*`（zap+lumberjack） | `infra/logger.ts` | console + log_level 过滤 |
| `server/route.go` + `handler/*` | `src/routes/*.ts` | Hono 路由，契约见 4.4 |
| `server/middleware/logger.go` | `src/middleware.ts` | 单请求结构化日志 |
| `go:embed frontend/dist` | wrangler `assets` | Static Assets |
| `templates/*.yaml` | 构建期内联 / assets | 同 `core/template.ts` |

### 4.3 关键等价性决策（parity 的核心）

1. **YAML 库与输出对齐**（`yaml`，eemeli/yaml）：
   - 用 Document/Node API 复刻 `yaml_patch.go` 全套操作（Document/Mapping/Sequence/Scalar 节点、Mapping 的 `Content` key-value 交替存储、注释随节点保留）——两个库节点模型同构，patch 逻辑可近乎直译。
   - 输出选项对齐 yaml.v3 默认行为：`indent: 4`（eemeli 默认 2，yaml.v3 默认 4）、`lineWidth: 0`（eemeli 默认 80 会折行，yaml.v3 不折行）。引号策略两者都按 YAML 1.2 core 启发式，预期接近，**以 golden diff 校准**。
   - JS 对象键序 = 插入序：每协议序列化器按 Go 结构体字段顺序构造对象（`type`、`name` 在前，协议字段随后），保证键序一致。
   - `IntOrString`：TS 用 `number | string`，解析时归一化，序列化原样输出（无 omitempty）。
   - 未知字段语义与 Go 保持一致：**订阅 YAML 的 proxies 走 typed 解析（未知字段丢弃）**；**模板的未知 section 走节点 patch（原样保留）**——这正是 Go 版 `TestBuildSubPreservesUnmodeledTemplateSections` 验证的行为。
   - 内置模板无 anchor（已核实）；外部用户模板的 anchor/alias 两侧库都原生支持，低风险。
2. **URL 解析**（Go `net/url` → WHATWG `URL`）：WHATWG 更严格（非法输入直接 throw，Go 宽容）；非特殊 scheme 的端口/userinfo/fragment 行为需逐协议核对（如 `url.hash` 带 `#` 且保持百分号编码，Go `Fragment` 已解码；WHATWG 对特殊 scheme 会剥离默认端口）。策略：能直译则直译，语义偏差处在 parser 内做输入归一化，golden 用例逐协议覆盖。
3. **国家匹配**（`GetContryName`）：Go 用 `strings.Contains` 遍历 map——**Go map 迭代顺序随机，同名多命中时结果本就不确定**；TS 对象键序固定，变为“插入序首个命中”，是确定性改进。golden 测试对多命中用例断言“任一合法国名”。
4. **国家组排序**：Go 用 `x/text/collate`（zh）。被排序的只有国家组，名称来自封闭集合（`CountryChineseName` 值 + “其他地区”）→ **从 Go 输出预生成静态排序表**，TS 查表排序，未知名称回退 `Intl.Collator('zh')`。排序结果完全确定，无 parity 风险。
5. **正则**（RE2 → JS RegExp）：`replace`/`remove` 是用户输入。JS 能力是超集（Go 不支持的 lookahead 等在 JS 可用，属放宽）；`$1`/`${name}` 捕获引用语义基本一致（JS 额外支持 `$&` 等，属放宽）；Unicode 边界：Go 按 rune、JS 按 UTF-16 码元，含 emoji/生僻字的节点名需用 `u` flag 处理，golden 覆盖。
6. **base64**：保持“补 padding + 严格解码”语义；`atob` 对非法字符 throw，与 Go `DecodeString` 报错行为对齐。
7. **HTTP 重试**：resty v3-beta 的默认重试触发条件（网络错误？5xx？）在移植 `infra/http.ts` 时对照文档/源码核实，测试覆盖；订阅拉取与模板拉取共用。
8. **错误文案**：所有中文错误消息（“参数错误: …”、“短链不存在或密码错误”等）是 API 契约的一部分（前端直接展示 `error.response.data`），逐字移植。

### 4.4 平台适配层设计

**路由契约**（gin 行为逐条对齐）：

| 路由 | 现有行为 | Worker 实现要点 |
| --- | --- | --- |
| `GET /convert/:config` | base64url JSON → 校验（sub/proxy 非空、sub 须 http 前缀且 URL 可解析、template http 校验、ruleProvider 名唯一）→ BuildSub → `text/plain` YAML；单订阅时 HEAD 拉 `subscription-userinfo` 透传；`nodeList` 模式只输出 proxies | 校验与错误文案逐字移植；`url.ParseRequestURI` → `new URL()` try/catch |
| `GET /s/:id` | `password` query；空密码=公开访问；更新 `last_request_time`；转换逻辑同 convert | store 读取 → 校验 → 回写时间 → 同 convert |
| `POST /short` | `ShouldBind` 按 Content-Type 绑定（前端实际发 JSON；form 也兼容）；自定义 ID 唯一性检查；无 ID 时随机生成（长度=`short_link_length`，碰撞重试）+ 8 位随机密码；返回 `{id, password}` JSON | JSON 为主契约；唯一性 get-then-put（竞态窗口见风险表） |
| `PUT /short` | `ShouldBindJSON`；`password` 必填；更新 config | 密码不符 → 401 |
| `GET /short/:id` | 返回 config JSON（前端重建表单用） | `application/json` |
| `DELETE /short/:id` | `password` query 校验后删除 | 密码不符 → 401 |
| `GET /` + `/assets/*` | `go:embed` 静态文件 | Static Assets；前端用相对路径（`appUrl`），子路径部署天然兼容 |

响应 Content-Type 保持 gin 语义：`c.String` → `text/plain`，`c.JSON` → `application/json`；状态码（400/401/500）与文案逐字对齐。

**订阅缓存**（`infra/cache.ts`，Cache API）：

- 键：合成 URL `https://sub2clash-cache.internal/<sha256-hex(原始订阅串)>`——与 Go 版“对 URL 字符串（含 `#名称` 后缀）做 sha256 做文件名”完全一致；userAgent **不进键**（Go 版同样不进）。
- 命中 → 直接用缓存体；未命中 → fetch（带 UA + 重试）→ 构造响应时写入 `Cache-Control: max-age=<cache_expire>` → `cache.put` → 返回。`cache.put` 失败（超大等）只记日志、不阻断请求。
- `refresh=true` → 跳过 match，直接 fetch + put（Go 版 refresh 也会重写文件缓存，语义一致）。
- 订阅响应若带 `Set-Cookie`，put 前删除该头（Go 文件缓存本就忽略 cookie，且订阅响应头不透传给客户端，仅 `subscription-userinfo` 例外）。
- 注意：Cache API 缓存按数据中心本地化、不全球复制——对“同一订阅被反复拉取”的场景足够；不同 PoP 首次仍会回源，属预期行为。

**短链存储**（`infra/store.ts`）——**已确定 D1**（2026-07-14）。D1 是 Cloudflare 托管的 SQLite 方言数据库（不开 read replication 时全部查询走主库、强一致），SQLite 版的 5 条点操作 SQL 一一对应，语义完整保留。现状使用面全在 `common/database/database.go` + `server/handler/short_link.go`，单表 `short_links(id TEXT 主键+唯一, config TEXT JSON, password TEXT, last_request_time INTEGER)`：

| # | SQL（gorm 生成形态） | 调用点 | D1 对应 |
| --- | --- | --- | --- |
| 1 | `SELECT * FROM short_links WHERE id = ? LIMIT 1` | POST /short 自定义 ID 检查 + 自动 ID 碰撞循环；PUT /short 读；GET /s/:id 读；GET /short/:id 读；DELETE /short/:id 读 | `db.prepare(...).first()` |
| 2 | `INSERT INTO short_links (id, config, password, last_request_time) VALUES (?,?,?,?)` | POST /short 创建 | `db.prepare(...).run()`；主键冲突 → “短链已存在”400 |
| 3 | `UPDATE short_links SET config = ? WHERE id = ?` | PUT /short | `db.prepare(...).run()` |
| 4 | `UPDATE short_links SET last_request_time = ? WHERE id = ?` | GET /s/:id —— **每次访问都写** | 同上（无 KV 式写限速问题） |
| 5 | `DELETE FROM short_links WHERE id = ?` | DELETE /short/:id | `db.prepare(...).run()` |

（外加 AutoMigrate 一次性建表/唯一索引；无列表/扫描/聚合/JOIN/排序。）

**Schema 迁移**（`worker/migrations/0001_init.sql`）：

```sql
CREATE TABLE IF NOT EXISTS short_links (
  id                TEXT PRIMARY KEY,
  config            TEXT NOT NULL,              -- ConvertConfig JSON（对应 gorm serializer:json）
  password          TEXT NOT NULL DEFAULT '',
  last_request_time INTEGER NOT NULL DEFAULT 0
);
```

**语义对齐要点**：

- 一致性：不开 read replication 时 D1 全部查询走主库，强一致、创建后立即可读——无 KV 的 60 s 传播窗口。
- 唯一性：`id TEXT PRIMARY KEY` 原子拒绝重复自定义 ID（现 gorm unique index 行为），无 get-then-put 竞态。
- `last_request_time`：只写字段（代码从不读取，推断为人工查库或遗留），默认保留以 parity；D1 无写限速压力。
- 附带收益：D1 Time Travel 提供 30 天时间点恢复。

**为什么不是 KV**（存档）：KV 最简，但有三个语义缺口——① 最终一致（全球传播最长 60 s，“创建→立即分享→他处打开”可能短暂 404）；② get-then-put 非原子（并发重复自定义 ID 静默覆盖，SQLite 版是约束报错）；③ 1 写/秒/key 限速（与“每访问写时间戳”模式冲突）。短链核心流程是“创建→分享→打开”，语义对齐优先。

**配置映射**（`infra/config.ts`；wrangler vars/secrets + `.dev.vars`，绑定名直接用 `SUB2CLASH_*` 保持兼容）：

| viper 键 | 环境变量 / 绑定名 | 默认值 | 备注 |
| --- | --- | --- | --- |
| `meta_template` | `SUB2CLASH_META_TEMPLATE` | GitHub raw URL（同现值） | |
| `clash_template` | `SUB2CLASH_CLASH_TEMPLATE` | GitHub raw URL（同现值） | |
| `request_retry_times` | `SUB2CLASH_REQUEST_RETRY_TIMES` | `3` | |
| `cache_expire` | `SUB2CLASH_CACHE_EXPIRE` | `300` | 写入缓存 `max-age` |
| `log_level` | `SUB2CLASH_LOG_LEVEL` | `info` | |
| `short_link_length` | `SUB2CLASH_SHORT_LINK_LENGTH` | `6` | |
| `address` | — | — | Workers 无监听地址，移除 |
| `request_max_file_size` | — | — | 死配置（代码未引用），建议移除 |

优先级差异：Go 是 配置文件 > env > 默认；Workers 只有 vars/secrets > 默认（无配置文件形态），文档中说明。

**日志**：`log_level` 过滤后映射到 `console.debug/log/warn/error`，Workers Logs 可 dashboard 查看 + `wrangler tail`；结构化单行（method/path/status/耗时/错误）。

**静态资产**：wrangler `assets.directory` 指向 `server/frontend/dist`（构建顺序：先前端后 Worker）；`/` 默认返回 index.html，与 gin `FileFromFS` 行为对齐。

**限额与性能**：多订阅合并用 `Promise.all` fan-out（子请求数 = 订阅数 + 1 次 HEAD；Free 6 并发连接对常见订阅数够用，Paid 宽裕）；内存 128 MB 对字符串处理足够；`cpu_ms` 保持默认 30 s，M3 实测后再定是否需要调高。

### 4.5 测试与 parity 策略

1. **移植现有 Go 测试**（结构断言型，可直接翻译）：
   - `common/sub_test.go`（478 行，含“模板未建模 section 保留”、规则 patch、国家分组等）→ vitest 用例逐条对应；
   - `test/parser/*` → 各协议解析正反用例；
   - `test/yaml_test.go` → yaml-patch 操作；
   - `server/route_test.go` → API 契约测试（用 Hono 的 `app.fetch(req)` 直接打路由，断言状态码/文案/Content-Type）。
2. **字节级 golden diff（双轨期）**：同一组请求分别打 Go 版与 Worker 版，输出逐字节 diff；差异必须为零或逐条书面解释（YAML 库差异容差清单）。这是最强 parity 证据，也是 E2E 脚本的形态。
3. **golden fixtures 录制（可选增强）**：Go 测试是结构断言而非字节断言，若要字节级 fixtures 需在**有 Go 工具的机器**上跑录制程序（本开发机未装 Go）；结构断言移植 + E2E diff 已能覆盖，fixtures 录制作为 M3 可选项。
4. **CPU/内存基准**（M3）：用真实订阅语料（记录大小分布：几十 KB / 几百 KB / 数 MB）实测 CPU ms，写入部署文档。Paid 计划已确认，CPU 不是部署门槛，基准仅作容量记录。

### 4.6 里程碑

| 里程碑 | 内容 | 验收标准 | 估时 | 状态 |
| --- | --- | --- | --- | --- |
| M0 准备 | pnpm workspace 初始化；`go mod tidy` 清 mihomo（有 Go 的机器/CI）；`wrangler d1 create` + 迁移文件 + 本地 D1 跑通；搭 vitest + wrangler dev 骨架 | `wrangler dev` + 本地 D1 全链路可跑；测试框架就绪 | 0.5–1 天 | ✅（`wrangler d1 create` 待部署时执行；迁移文件已写好在 `worker/migrations/`） |
| M1 领域移植 | base64/类型/国家数据 → 10 parser → 转换管线 + yaml-patch + 国家分组 | Go 测试移植后全绿；YAML 输出结构断言全过 | 3–5 天 | ✅（158 测试全绿；单代理顺序完成，未拆分并行） |
| M2 Worker 壳 | 路由/契约、Cache API 缓存、D1 存储、配置、日志、Static Assets | API 契约测试全过；本地全链路可用（含短链 CRUD） | 2–3 天 | ✅（21 路由测试 + wrangler dev 冒烟全过） |
| M3 部署验证 | 部署 preview；E2E 字节 diff 对照 Go 版；CPU/内存基准；README 更新 | parity 报告（diff 为零或容差清单）；基准数据落档 | 1–2 天 | 🔶 本地冒烟完成；远程部署 + 字节 diff 待做（需 CF 凭据 / Go 环境） |
| M4 切换收尾 | 双轨期后移除/归档 Go 代码与 `.goreleaser.yaml`/`Containerfile`/`compose.yml`；CI 更新 | Go 版下线；文档一致 | 0.5–1 天 | ⬜ 未开始（等双轨期） |

实现说明：M1 三条线未拆子代理并行——移植过程中发现各层耦合紧密（URL 解析语义、YAML 引号策略、IntOrString 边界都跨层），单线程顺序移植 + 即时测试反馈反而更快更稳。

### 4.7 部署 runbook（部署与回滚）

**前置**：CF 账户（Workers Paid，已确认）；`wrangler` CLI（`npm i -D wrangler`）；`wrangler login`。

**一次性开通**：

```bash
# 1. 创建 D1 数据库（记下返回的 database_id，填入 worker/wrangler.jsonc 的 database_id 占位符）
wrangler d1 create sub2clash

# 2. 应用迁移（迁移文件已写好：worker/migrations/0001_init.sql）
#    注意：wrangler dev 不会自动应用迁移，本地/远程都要手动执行一次
wrangler d1 migrations apply sub2clash --local
wrangler d1 migrations apply sub2clash --remote

# 3. 前端构建（Static Assets 来源）
cd server/frontend && npm ci && npm run build
```

**本地开发**：

```bash
cd worker
cp .dev.vars.example .dev.vars   # 可选；不改则用 wrangler.jsonc vars
pnpm test                        # 158 个测试（含生成文件检查）
wrangler dev --port 8787         # 本地 Worker + 本地 D1 + 静态资产
node scripts/smoke.mjs           # 冒烟：短链全流程 + 真实模板拉取 + 缓存命中
```

**wrangler.jsonc**（worker/ 目录）：

```jsonc
{
  "name": "sub2clash",
  "main": "src/index.ts",
  "compatibility_date": "2026-07-01",
  "assets": {
    "directory": "../server/frontend/dist"   // 静态文件优先命中，API 路径自动落到 Worker
  },
  "d1_databases": [
    {
      "binding": "DB",
      "database_name": "sub2clash",
      "database_id": "<返回的 database_id>",
      "migrations_dir": "migrations"
    }
  ],
  "vars": {
    "SUB2CLASH_META_TEMPLATE": "https://raw.githubusercontent.com/bestnite/sub2clash/refs/heads/main/templates/template_meta.yaml",
    "SUB2CLASH_CLASH_TEMPLATE": "https://raw.githubusercontent.com/bestnite/sub2clash/refs/heads/main/templates/template_clash.yaml",
    "SUB2CLASH_REQUEST_RETRY_TIMES": "3",
    "SUB2CLASH_CACHE_EXPIRE": "300",
    "SUB2CLASH_LOG_LEVEL": "info",
    "SUB2CLASH_SHORT_LINK_LENGTH": "6"
  }
}
```

配置项全部是公开值，**无需 secrets**；本地开发变量放 `worker/.dev.vars`（同名）。

**部署**：`wrangler deploy`。

**部署后验证清单**：

1. `GET /` 返回前端页面；`GET /assets/*` 静态资源正常。
2. `GET /convert/<base64>`：单订阅 → YAML + `subscription-userinfo` 响应头；多订阅合并；`nodeList` 模式。
3. 短链全流程：`POST /short`（自动 ID + 自定义 ID）→ `GET /s/:id?password=` → `PUT /short` → `GET /short/:id` → `DELETE /short/:id`；错误密码 → 401 文案逐字一致。
4. 缓存：同一订阅第二次请求命中缓存；`refresh=true` 绕过。
5. 错误路径：非法 base64、sub/proxy 全空、ruleProvider 重名——错误文案与 Go 版逐字一致。

**回滚预案**：双轨期 Go 版独立运行（现有部署），Worker 版异常时路由切回 Go 版，D1 数据不受影响；Go 版下线后回滚依赖 Worker 版本回退（`wrangler rollback`）+ D1 Time Travel。

### 4.8 实现容差清单（2026-07-14 实现记录）

实现中实测确认/发现的与 Go 版的差异。除特别注明外，均为**行为等价、仅错误文案或极端边界不同**；自有错误文案（“参数错误: …”“短链已存在”等）逐字移植。

**已解决（不构成容差）**：

1. **URL 解析**：WHATWG URL 与 Go net/url 在代理链接常见形态上分歧明显（空 host 抛错 vs 报 missing server host、IPv6 括号保留、userinfo 不解码、端口范围抛错时机）。实现为手写 Go 兼容解析层（`core/parser/go-url.ts`，逐段镜像 parse/parseAuthority/parseHost/getScheme/unescape/ParseQuery），Go 解析器测试 93 例全过。
2. **YAML 引号策略**：yaml.v3 stringv 对 YAML 1.1 布尔（yes/on/off…）、base-60、timestamp 强制加引号，eemeli（YAML 1.2 core）不加——`makeStringScalar`/`makeKeyScalar` 已补齐；数值/布尔/null 形态字符串两库都自动引号。
3. **嵌套 struct 的 omitempty**：已从 yaml.v3 源码核实 isZero 递归判零——空 `reality-opts`/`ech-opts` 等不会输出，TS 版同规则。
4. **国家组 `lazy` 字段**：yaml.v3 对无 omitempty 的 `lazy` 恒输出（含 `lazy: false`），TS 版同款（冒烟已验证）。
5. **缓存层**：`match`/`put` 在 `caches.default`（Cache）上而非 `caches`（CacheStorage）——实现中踩到并已修复（冒烟：二次请求 24s → 62ms）。

**容差（行为等价，不可/不必逐字复现）**：

| # | 容差 | 说明 |
| --- | --- | --- |
| 1 | Go 运行时错误文案 | JSON 解析、URL 校验、base64 之外的底层错误（Go `json`/`url` 包文案）无法逐字复现；TS 用近似文案。行为一致：同样报错、同样回退/拒绝。base64 错误（`illegal base64 data at input byte N`）已逐字复现（手写严格解码器，避开 atob 静默去空白的差异） |
| 2 | 非 UTF-8 字节 | Go `string(bytes)` 保留原始字节；TS 按 UTF-8 解码（非法序列 → U+FFFD）。仅影响非法编码的订阅/密码内容，合法输入无差异 |
| 3 | resty 重试触发面 | resty v3.0.0-beta.3 仅重试“临时性”网络错误（已从该版本源码核实）；JS fetch 无法区分临时/永久，近似为全部网络错误重试（超集）。退避策略对齐：100ms–2s 封顶指数退避 + 抖动，尊重 Retry-After；429/≥500（除 501）重试也对齐 |
| 4 | DELETE 失败尾随垃圾 | Go `c.String(500, "删除失败", err)` 因 Sprintf 产生 `删除失败%!(EXTRA …)` 尾巴；TS 版只输出“删除失败”（仅 DB 错误路径，前端仅展示不解析） |
| 5 | map 迭代顺序 | Go 的 rule-provider patch、replace 多 pattern、国家名多键命中都是随机序；TS 为确定序（插入序/源文件键序）。属确定性改进；同一输入 Go 版两次运行结果可能不同，TS 版恒定 |
| 6 | 国家组排序 | Go 用 x/text zh collation，TS 用 ICU `Intl.Collator('zh')`（同为 CLDR 拼音序）；仅影响国家组展示顺序，字节级 diff 时可能出现组序差异 |
| 7 | IPv6 zone ID / host 内 %3A | Go parseHost 对括号内 IPv6 做 netip 校验 + zone 处理；TS 版跳过（代理链接不涉及）；host 内 `%3A` 解码后参与端口切分的极端场景未对齐 |
| 8 | yaml.v3 重复键/注释边缘 | eemeli 对重复 mapping 键更宽容（Go yaml.v3 部分场景报错）；foot comment 前的空行数两库可能差一行。模板与常见订阅不触发 |
| 9 | IntOrString 的 null 端口 | 订阅 YAML 中 `port:`（null）——Go 行为依赖 d.null 对非可空类型报错的细节；TS 版直接报错触发回退链，结果一致（回退） |
| 10 | 模板 URL 重序列化 | Go `uri.String()` 会做转义归一化/默认端口处理；TS 版仅小写化 scheme、其余原样。现实模板 URL（https 普通链接）两者一致 |
| 11 | gin 校验错误文案 | POST/PUT /short 的 binding 错误用 gin 的固定文案（`Error:Field validation for 'X' failed on the 'required' tag`）逐字复现；多字段同时缺失时 gin 的拼接顺序未对齐（报第一个） |
| 12 | SSRF 出站守卫（对齐上游 v1.1.5） | Worker 版在 `fetchWithRetry` 出口以语法级守卫（`infra/ssrf.ts`）拦截 环回/私网/链路本地/metadata/CGNAT/基准段/userinfo/非 http(s) 目标，并重定向逐跳复验（≤10 跳），对齐上游 v1.1.5 拦截语义；被拦目标由现有路径包装为 `SUBSCRIPTION_LOAD_FAILED`/`TEMPLATE_LOAD_FAILED`/`NETWORK_REQUEST_FAILED`（API 可见错误码与上游路径一致），日志复用 `load subscription failed`/`load template failed`。**有意差异**：① 无拨号时 IP 钉选 / 无 DoH（Workers 无 DNS API，依托 Cloudflare 平台连接层 SSRF 兜底）；②「主机名解析到私网 IP」由平台保障、应用层守卫不覆盖（错误文案不同但同样被拦）；③ userinfo 一律拒（较 Go 初始请求行为略严）；④ 重定向各跳保持原方法（303→GET 罕见场景未特殊处理）。详见 `docs/worker-ssrf-upgrade-plan.md` |

**未验证项（需后续环境）**：

- E2E 字节级 diff 对照 Go 版（需有 Go 的机器录 golden fixtures；本开发机无 Go）
- 远程部署后的平台行为（Cloudflare 出口 IP/TLS 指纹对订阅源的影响，属平台固有差异，见 §6 风险登记）
- `wrangler d1 create` 真实 database_id（需 CF 凭据）

## 5. 决策点状态

### 5.1 已决策

| 决策 | 结论 | 确认 |
| --- | --- | --- |
| 迁移方案 | A：TypeScript 完全重写 | 2026-07-14 FactrueSolin |
| 部署计划 | Workers Paid（$5/月） | 2026-07-14 FactrueSolin |
| 短链存储 | D1（SQLite 语义完整保留） | 2026-07-14 FactrueSolin |

### 5.2 软默认（不阻塞开工，有异议即改）

1. **双轨对照期**：默认保留——M3 期间 Worker 版与 Go 版并行，做字节级 E2E diff（parity 最强证据），验证通过后 Go 版下线。若想直接切换，M3 前说一声即可。
2. **`RequestMaxFileSize` 死配置**：默认移除（TS 版不携带）。
3. **`last_request_time`**：默认保留（每 GET /s/:id 写入，与现版一致；D1 无写限速压力，保留人工查库能力）。
4. **仓库形态**：M4 时再定（彻底移除或移入 `legacy/`）。
5. **resty 重试语义**：非决策项——M1 移植 `infra/http.ts` 时对照文档/源码核实，golden 用例覆盖。

## 6. 风险登记

| 风险 | 等级 | 缓解 |
| --- | --- | --- |
| YAML 输出与 Go 版字节级不一致 | 中 | 结构断言移植 + E2E 字节 diff；eemelyaml 选项对齐（`indent: 4`、`lineWidth: 0`、键序、引号）；容差清单逐条书面解释 |
| URL 解析语义差异（WHATWG 严格 vs Go 宽容） | 中 | 逐协议 golden 覆盖；偏差处在 parser 内归一化输入 |
| 订阅源封禁 Cloudflare 出口 IP / TLS 指纹 | 中 | Workers 无法伪装指纹；属平台固有差异，文档说明；`userAgent` 配置保留 |
| 大订阅超 CPU / 内存（128 MB） | 低 | 已确认 Paid（30 s 默认 CPU）；M3 实测仅作文档记录；极端情况 `cpu_ms` 调高 |
| 正则/排序语义差异 | 低 | 排序用静态表完全确定；正则差异多为 JS 超集（放宽）；测试覆盖 |
| D1 单主全球延迟（短链读写集中主库） | 低 | 短链操作低频小负载；可开 Smart Placement 让 Worker 靠近 D1；必要时启用 read replication（Sessions API，beta） |
| Cache API 按数据中心本地化（不全球复制） | 低 | 对重复拉取场景足够；首次回源属预期；如需全球共享缓存可改 KV |
| 实施中同一问题三种方法都失败 | — | 按约定停下来向人类求助，不无限重试 |
