// 对应 Go config/config.go（viper）。Workers 无配置文件，配置载体换成 wrangler
// vars / 环境变量（键名保持 SUB2CLASH_* 前缀兼容），默认值与 Go 版一致。
// 死配置 address / request_max_file_size 不携带（见迁移文档 §4.4）。

import type { RenderNamespaceLike } from '../do/types';

export interface WorkerEnv {
  SUB2CLASH_META_TEMPLATE?: string;
  SUB2CLASH_CLASH_TEMPLATE?: string;
  SUB2CLASH_REQUEST_RETRY_TIMES?: string;
  SUB2CLASH_CACHE_EXPIRE?: string;
  SUB2CLASH_LOG_LEVEL?: string;
  SUB2CLASH_SHORT_LINK_LENGTH?: string;
  DB?: D1Database;
  /** Render DO 绑定（wrangler.jsonc durable_objects；见 docs/worker-do-render-plan.md）。 */
  RENDER_DO?: RenderNamespaceLike;
}

export interface WorkerConfig {
  metaTemplate: string;
  clashTemplate: string;
  requestRetryTimes: number;
  cacheExpire: number;
  logLevel: string;
  shortLinkLength: number;
}

const DEFAULTS = {
  metaTemplate:
    'https://raw.githubusercontent.com/bestnite/sub2clash/refs/heads/main/templates/template_meta.yaml',
  clashTemplate:
    'https://raw.githubusercontent.com/bestnite/sub2clash/refs/heads/main/templates/template_clash.yaml',
  requestRetryTimes: 3,
  cacheExpire: 60 * 5,
  logLevel: 'info',
  shortLinkLength: 6,
};

function parseIntEnv(raw: string | undefined, name: string, fallback: number): number {
  if (raw === undefined || raw === '') {
    return fallback;
  }
  const n = Number(raw);
  // Go viper：非法整数 → 启动失败（panic）。TS 版同样 fail-fast，避免静默错误配置。
  if (!Number.isFinite(n) || !Number.isInteger(n)) {
    throw new Error(`invalid ${name}: ${raw}`);
  }
  return n;
}

export function loadConfig(env: WorkerEnv): WorkerConfig {
  return {
    metaTemplate: env.SUB2CLASH_META_TEMPLATE || DEFAULTS.metaTemplate,
    clashTemplate: env.SUB2CLASH_CLASH_TEMPLATE || DEFAULTS.clashTemplate,
    requestRetryTimes: parseIntEnv(env.SUB2CLASH_REQUEST_RETRY_TIMES, 'SUB2CLASH_REQUEST_RETRY_TIMES', DEFAULTS.requestRetryTimes),
    cacheExpire: parseIntEnv(env.SUB2CLASH_CACHE_EXPIRE, 'SUB2CLASH_CACHE_EXPIRE', DEFAULTS.cacheExpire),
    logLevel: env.SUB2CLASH_LOG_LEVEL || DEFAULTS.logLevel,
    shortLinkLength: parseIntEnv(env.SUB2CLASH_SHORT_LINK_LENGTH, 'SUB2CLASH_SHORT_LINK_LENGTH', DEFAULTS.shortLinkLength),
  };
}
