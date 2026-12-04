# sub2clash

将订阅链接转换为 Clash、Clash.Meta 配置  
[预览](https://clash.nite07.com/)

> **本仓库提供两种实现**：
>
> - **Cloudflare Workers 版（推荐的部署方式）**：`worker/` 目录，原版 Go 服务的完全
>   TypeScript 重写（Hono + D1 + Cache API + Static Assets），158 测试全绿，
>   本地 `wrangler dev` 全链路验证通过。部署方式见下文「部署 → 方式一」，
>   与原版差异见「与原版区别」。
> - **原版 Go 服务**：完整保留在仓库根目录，Docker/二进制照旧运行，
>   用于并行对照与回滚。
>
> 迁移计划、实现容差清单与完整部署 runbook 见
> [docs/refactor-cloudflare-workers.md](./docs/refactor-cloudflare-workers.md)。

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

### 部署

#### 方式一：Cloudflare Workers（推荐）

无服务器部署：Worker 运行在 Cloudflare 边缘网络，短链数据存 D1，前端走
Static Assets，订阅缓存用 Cache API。部署后获得 `*.workers.dev` 子域名，
也可绑定自己的域名。

前置：Cloudflare 账户（建议 Workers Paid 计划）与
[wrangler CLI](https://developers.cloudflare.com/workers/wrangler/)。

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

**部署后验证清单**

1. `GET /` 返回前端页面；`GET /assets/*` 静态资源正常。
2. `GET /convert/<base64>`：单订阅 → YAML + `subscription-userinfo` 响应头；多订阅合并；`nodeList` 模式。
3. 短链全流程：`POST /short`（自动 ID + 自定义 ID）→ `GET /s/:id?password=` → `PUT /short` → `GET /short/:id` → `DELETE /short/:id`。
4. 缓存：同一订阅第二次请求命中缓存；`refresh=true` 绕过。
5. 错误路径：非法 base64、sub/proxy 全空、ruleProvider 重名——错误文案与 Go 版逐字一致。

**本地开发**

```bash
pnpm install
cd worker
cp .dev.vars.example .dev.vars                    # 可选；不改则用 wrangler.jsonc 的 vars
wrangler d1 migrations apply sub2clash --local    # 注意：wrangler dev 不会自动应用迁移
pnpm dev                                          # 本地 Worker + 本地 D1 + 静态资产
pnpm test                                         # 158 个测试
pnpm smoke                                        # 冒烟：短链全流程 + 真实模板拉取 + 缓存命中
```

#### 方式二：原版部署（Docker / 二进制）

- [docker compose](./compose.yml)
- 运行[二进制文件](https://github.com/bestnite/sub2clash/releases/latest)

##### Reverse proxy under a subpath

The same build supports both `/` and a subpath such as `/sub2clash/`.
Redirect the path without a trailing slash, and strip the prefix before
forwarding requests to sub2clash:

```nginx
location = /sub2clash {
    return 308 /sub2clash/$is_args$args;
}

location /sub2clash/ {
    # The trailing slash strips /sub2clash/ from the upstream request.
    proxy_pass http://127.0.0.1:8011/;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

Open `https://www.example.com/sub2clash/`. Assets, API requests, conversion
links, and short links stay under this prefix. No application configuration
or separate frontend build is required. The trailing-slash redirect is required
so the browser resolves relative assets inside the subpath.

### 配置

支持多种配置方式，按优先级排序：

1. **配置文件**：支持多种格式（YAML、JSON），按以下优先级搜索：
   - `config.yaml` / `config.yml`
   - `config.json`
   - `sub2clash.yaml` / `sub2clash.yml`
   - `sub2clash.json`
2. **环境变量**：使用 `SUB2CLASH_` 前缀，例如 `SUB2CLASH_ADDRESS=0.0.0.0:8011`
3. **默认值**：内置默认配置

| 配置项                | 环境变量                        | 说明                                    | 默认值                                                                                               |
| --------------------- | ------------------------------- | --------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| address               | SUB2CLASH_ADDRESS               | 服务监听地址                            | `0.0.0.0:8011`                                                                                       |
| meta_template         | SUB2CLASH_META_TEMPLATE         | 默认 meta 模板 URL                      | `https://raw.githubusercontent.com/bestnite/sub2clash/refs/heads/main/templates/template_meta.yaml`  |
| clash_template        | SUB2CLASH_CLASH_TEMPLATE        | 默认 clash 模板 URL                     | `https://raw.githubusercontent.com/bestnite/sub2clash/refs/heads/main/templates/template_clash.yaml` |
| request_retry_times   | SUB2CLASH_REQUEST_RETRY_TIMES   | 请求重试次数                            | `3`                                                                                                  |
| request_max_file_size | SUB2CLASH_REQUEST_MAX_FILE_SIZE | 请求文件最大大小（byte）                | `1048576`                                                                                            |
| cache_expire          | SUB2CLASH_CACHE_EXPIRE          | 订阅缓存时间（秒）                      | `300`                                                                                                |
| log_level             | SUB2CLASH_LOG_LEVEL             | 日志等级：`debug`,`info`,`warn`,`error` | `info`                                                                                               |
| short_link_length     | SUB2CLASH_SHORT_LINK_LENGTH     | 短链长度                                | `6`                                                                                                  |

> **Workers 版注意**：没有配置文件，配置由 `worker/wrangler.jsonc` 的 `vars`
> （生产）或 `worker/.dev.vars`（本地）提供，变量名与上表完全一致。上表中的
> `address`（平台决定监听方式）与 `request_max_file_size`（原版死配置，代码中
> 无任何读取点）Workers 版不携带。

#### 配置文件示例

参考示例文件：

- [config.example.yaml](./config.example.yaml) - YAML 格式
- [config.example.json](./config.example.json) - JSON 格式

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

Workers 版是对原版 Go 服务的**完全重写**，目标是**行为等价**：API 契约（路径、
方法、请求/响应格式、状态码）、错误文案（自有文案逐字移植）与 YAML 输出逐项
对齐，Go 版全部测试已移植（解析器 93 例 + 转换管线 7 例 + 路由契约 21 例 +
YAML/工具/国家匹配 37 例 = 158 例，全绿）。

差异集中在平台适配层：

| 方面 | 原版（Go） | Workers 版（TypeScript） |
| --- | --- | --- |
| 运行形态 | 单二进制 / Docker 容器，自托管服务器 | Cloudflare Workers 边缘运行时，无服务器 |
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
fixtures）见 [docs/refactor-cloudflare-workers.md §4.8](./docs/refactor-cloudflare-workers.md)。

## 开发

### 添加新协议支持

添加新协议支持需要实现以下组件：

1. 在 `parser` 目录下实现协议解析器，用于解析节点链接
2. 在 `model/proxy` 目录下定义协议结构体

Workers 版对应位置：`worker/src/core/parser/`（解析器）与
`worker/src/core/model/proxy/`（协议类型 + 字段规格表）。

## 贡献者

[![](https://contrib.rocks/image?repo=bestnite/sub2clash)](https://github.com/bestnite/sub2clash/graphs/contributors)
