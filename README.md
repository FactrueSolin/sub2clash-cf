# sub2clash

将订阅链接转换为 Clash、Clash.Meta 配置  
[预览](https://clash.nite07.com/)

> 本仓库是基于原版 [bestnite/sub2clash](https://github.com/bestnite/sub2clash)（Go 版）
> 重写的 **Cloudflare Workers 实现**：`worker/` 目录为完全 TypeScript 重写
> （Hono + D1 + Cache API + Static Assets + Durable Objects），206 测试全绿，本地 `wrangler dev`
> 全链路验证通过。与原版差异见「与原版区别」；迁移计划、实现容差清单与
> 完整部署 runbook 见 [docs/refactor-cloudflare-workers.md](./docs/refactor-cloudflare-workers.md)；
> 渲染管线迁移到 Durable Object（免费版可用）的方案与实现记录见 [docs/worker-do-render-plan.md](./docs/worker-do-render-plan.md)。

## 特性

- 开箱即用的规则、策略组配置
- 自动根据节点名称按国家划分策略组
- 多订阅合并
- 自定义 Rule Provider、Rule
- 支持多种协议
  - Shadowsocks
  - ShadowsocksR
  - Vmess
  - Vless （Clash.Meta）
  - Trojan
  - Hysteria （Clash.Meta）
  - Hysteria2 （Clash.Meta）
  - Socks5
  - Anytls （Clash.Meta）
  - Tuic （Clash.Meta）

## 使用

### 部署（Cloudflare Workers）

无服务器部署：Worker 运行在 Cloudflare 边缘网络，短链数据存 D1，前端走
Static Assets，订阅缓存用 Cache API。部署后获得 `*.workers.dev` 子域名，
也可绑定自己的域名。

前置：Cloudflare 账户与 [wrangler CLI](https://developers.cloudflare.com/workers/wrangler/)。

> **Workers Free（免费）计划可用**：CPU 密集的渲染管线（模板解析、节点解析、
> YAML 序列化）运行在 Durable Object（每请求 CPU 上限 30 秒），Worker 自身只做
> 路由与网络 I/O，CPU 开销远低于免费版每请求 10ms 的限额。
> 免费版配额：Worker 100k 请求/天、Durable Object 100k 请求/天；Paid 计划同样可用。

**一次性开通**

```bash
# 1. 登录 Cloudflare
wrangler login

# 2. 创建 D1 数据库；把返回的 database_id 填入 worker/wrangler.jsonc 的 database_id 字段
wrangler d1 create sub2clash

# 3. 应用数据库迁移（迁移文件已备好：worker/migrations/0001_init.sql）
wrangler d1 migrations apply sub2clash --remote

# 4. 构建前端（Static Assets 来源）
cd server/frontend && npm ci && npm run build
```

**部署**

```bash
# 仓库根目录
pnpm install
cd worker
pnpm deploy        # 即 wrangler deploy
```

配置项全部是公开值，由 `worker/wrangler.jsonc` 的 `vars` 提供，**无需 secrets**。

**本地开发**

```bash
pnpm install
cd worker
cp .dev.vars.example .dev.vars                    # 可选；不改则用 wrangler.jsonc 的 vars
wrangler d1 migrations apply sub2clash --local    # 注意：wrangler dev 不会自动应用迁移
pnpm dev                                          # 本地 Worker + 本地 D1 + 静态资产
pnpm test                                         # 206 个测试
pnpm smoke                                        # 冒烟：短链全流程 + 真实模板拉取 + 缓存命中
```

### 配置

配置由 `worker/wrangler.jsonc` 的 `vars`（生产）或 `worker/.dev.vars`（本地）
提供，变量名沿用原版的 `SUB2CLASH_*` 前缀；未设置的使用内置默认值。
本地开发可复制 `worker/.dev.vars.example` 为 `.dev.vars` 按需修改。

| 配置项              | 环境变量                        | 说明                                    | 默认值                                                                                               |
| ------------------- | ------------------------------- | --------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| meta_template       | SUB2CLASH_META_TEMPLATE         | 默认 meta 模板 URL                      | `https://raw.githubusercontent.com/bestnite/sub2clash/refs/heads/main/templates/template_meta.yaml`  |
| clash_template      | SUB2CLASH_CLASH_TEMPLATE        | 默认 clash 模板 URL                     | `https://raw.githubusercontent.com/bestnite/sub2clash/refs/heads/main/templates/template_clash.yaml` |
| request_retry_times | SUB2CLASH_REQUEST_RETRY_TIMES   | 请求重试次数                            | `3`                                                                                                  |
| cache_expire        | SUB2CLASH_CACHE_EXPIRE          | 订阅缓存时间（秒）                      | `300`                                                                                                |
| log_level           | SUB2CLASH_LOG_LEVEL             | 日志等级：`debug`,`info`,`warn`,`error` | `info`                                                                                               |
| short_link_length   | SUB2CLASH_SHORT_LINK_LENGTH     | 短链长度                                | `6`                                                                                                  |

### API

#### `GET /convert/:config`

获取 Clash/Clash.Meta 配置链接

| Path 参数 | 类型   | 说明                                           |
| --------- | ------ | ---------------------------------------------- |
| config    | string | Base64 URL Safe 编码后的 JSON 字符串，格式如下 |

##### `config` JSON 结构

| Query 参数         | 类型              | 是否必须                 | 默认值    | 说明                                                                                                     |
| ------------------ | ----------------- | ------------------------ | --------- | -------------------------------------------------------------------------------------------------------- |
| clashType          | int               | 是                       | 1         | 配置文件类型 (1: Clash, 2: Clash.Meta)                                                                   |
| subscriptions      | []string          | sub/proxy 至少有一项存在 | -         | 订阅链接（v2ray 或 clash 格式），可以在链接结尾加上`#名称`，来给订阅中的节点加上统一前缀（可以输入多个） |
| proxies            | []string          | sub/proxy 至少有一项存在 | -         | 节点分享链接（可以输入多个）                                                                             |
| refresh            | bool              | 否                       | `false`   | 强制刷新配置（默认缓存 5 分钟）                                                                          |
| template           | string            | 否                       | -         | 外部模板链接或内部模板名称                                                                               |
| ruleProviders      | []RuleProvider    | 否                       | -         | 规则                                                                                                     |
| rules              | []Rule            | 否                       | -         | 规则                                                                                                     |
| autoTest           | bool              | 否                       | `false`   | 国家策略组是否自动测速                                                                                   |
| lazy               | bool              | 否                       | `false`   | 自动测速是否启用 lazy                                                                                    |
| sort               | string            | 否                       | `nameasc` | 国家策略组排序策略，可选值 `nameasc`、`namedesc`、`sizeasc`、`sizedesc`                                  |
| replace            | map[string]string | 否                       | -         | 通过正则表达式重命名节点                                                                                 |
| remove             | string            | 否                       | -         | 通过正则表达式删除节点                                                                                   |
| nodeList           | bool              | 否                       | `false`   | 只输出节点                                                                                               |
| ignoreCountryGroup | bool              | 否                       | `false`   | 是否忽略国家分组                                                                                         |
| userAgent          | string            | 否                       | -         | 订阅 user-agent                                                                                          |
| useUDP             | bool              | 否                       | `false`   | 是否使用 UDP                                                                                             |

###### `RuleProvider` 结构

| 字段     | 类型   | 说明                                                             |
| -------- | ------ | ---------------------------------------------------------------- |
| behavior | string | rule-set 的 behavior                                             |
| url      | string | rule-set 的 url                                                  |
| group    | string | 该规则集使用的策略组名                                           |
| prepend  | bool   | 如果为 `true` 规则将被添加到规则列表顶部，否则添加到规则列表底部 |
| name     | string | 该 rule-provider 的名称，不能重复                                |

###### `Rule` 结构

| 字段    | 类型   | 说明                                                             |
| ------- | ------ | ---------------------------------------------------------------- |
| rule    | string | 规则                                                             |
| prepend | bool   | 如果为 `true` 规则将被添加到规则列表顶部，否则添加到规则列表底部 |

### 模板

可以通过变量自定义模板中的策略组代理节点  
具体参考下方默认模板

- `<all>` 为添加所有节点
- `<countries>` 为添加所有国家策略组
- `<地区二位字母代码>` 为添加指定地区所有节点，例如 `<hk>` 将添加所有香港节点

#### 默认模板

- [Clash](./templates/template_clash.yaml)
- [Clash.Meta](./templates/template_meta.yaml)

## 与原版区别

Workers 版是基于原版 [bestnite/sub2clash](https://github.com/bestnite/sub2clash)（Go 版）
的**完全重写**（原版 Go 代码完整保留在仓库根目录），目标是**行为等价**：API 契约（路径、
方法、请求/响应格式、状态码）、错误文案（自有文案逐字移植）与 YAML 输出逐项
对齐，Go 版全部测试已移植（解析器 93 例 + 转换管线 14 例 + 路由契约 26 例 +
YAML/工具/国家匹配 37 例 + 基础设施 32 例 + RenderDO 4 例 = 206 例，全绿）。

差异集中在平台适配层：

| 方面 | 原版（Go） | Workers 版（TypeScript） |
| --- | --- | --- |
| 运行形态 | 单二进制 / Docker 容器，自托管服务器 | Cloudflare Workers 边缘运行时，无服务器 |
| 渲染管线 | 单进程内完成解析与序列化 | Worker 做 I/O（模板/订阅拉取、缓存、SSRF 守卫），纯计算渲染在 Durable Object（RenderDO），免费版可用 |
| 短链存储 | SQLite（gorm，`data/sub2clash.db`，需卷持久化） | D1（单表 `short_links`，5 个点操作一一对应，强一致 + 原子主键） |
| 订阅缓存 | `subs/` 目录文件缓存（sha256 文件名 + mtime） | Cache API（`caches.default`，`max-age` TTL 精确复刻缓存语义） |
| 配置来源 | viper 配置文件 + 环境变量 | wrangler `vars` / `.dev.vars`（变量名不变） |
| 日志 | zap + lumberjack（按大小切分文件） | `console.*` → Workers Logs（dashboard 可看，`wrangler tail` 实时查） |
| 内置模板 | 运行时从 `templates/` 目录加载 | 构建期内联为字符串常量（按内置模板名引用不变） |
| HTTP 客户端 | resty（含重试） | fetch + 重试包装（重试条件与指数退避对齐 resty v3.0.0-beta.3） |
| 前端托管 | Go 二进制内嵌提供 | Cloudflare Static Assets（同一份 `server/frontend` 构建产物） |
| `request_max_file_size` | 存在（死配置） | 移除 |

**已知容差**（行为等价，仅错误文案或极端边界不同，共 11 项，择要）：

- Go 运行时底层错误文案（`json`/`url` 包文本）无法逐字复现，TS 版用近似文案；行为一致（同样报错、同样拒绝/回退）。base64 错误文案已逐字复现。
- resty 重试触发面为超集：JS fetch 无法区分临时/永久性网络错误，故全部网络错误都重试；429 / ≥500（除 501）与退避策略（100ms–2s 指数退避 + 抖动，尊重 Retry-After）已对齐。
- Go 的 map 迭代随机序（rule-provider patch、replace 多 pattern、国家名多键命中）在 TS 版为确定序——确定性改进。
- 国家组排序用 `Intl.Collator('zh')`（CLDR 拼音序，与 Go x/text zh collation 同类），仅影响组展示顺序。

完整 11 项容差清单与未验证项（E2E 字节级 diff 需有 Go 环境的机器录 golden
fixtures）见 [docs/refactor-cloudflare-workers.md §4.8](./docs/refactor-cloudflare-workers.md).

## 社区项目

以下项目由社区独立维护，不属于本仓库，功能与实现可能与本项目存在差异：

- [sub2clash-cf](https://github.com/FactrueSolin/sub2clash-cf)：Cloudflare Workers 实现（TypeScript 重写），短链存于 D1，订阅缓存使用 Cache API，以静态资源形式托管前端，适合无服务器部署。[演示](https://clash.sereniblue.com/)

## 开发

### 添加新协议支持

添加新协议支持需要实现以下组件：

1. 在 `parser` 目录下实现协议解析器，用于解析节点链接
2. 在 `model/proxy` 目录下定义协议结构体

Workers 版对应位置：`worker/src/core/parser/`（解析器）与
`worker/src/core/model/proxy/`（协议类型 + 字段规格表）。

## 贡献者

[![](https://contrib.rocks/image?repo=bestnite/sub2clash)](https://github.com/bestnite/sub2clash/graphs/contributors)
