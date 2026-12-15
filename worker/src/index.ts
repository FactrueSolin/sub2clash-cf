// sub2clash Cloudflare Workers 入口。
//
// 路由对应 Go server/route.go：
// - GET  /convert/:config
// - GET  /s/:id
// - POST /short
// - PUT  /short
// - GET  /short/:id
// - DELETE /short/:id
// 静态前端（server/frontend/dist）由 wrangler assets 直接服务（wrangler.jsonc），
// Worker 只处理 API 路由；未命中资产的回退请求才会进入本 Worker。

import { Hono } from 'hono';
import type { AppContext, AppEnv, CacheLike } from './context';
import { loadConfig, type WorkerEnv } from './infra/config';
import { createLogger, type Logger } from './infra/logger';
import { createD1Store, type ShortLinkStore } from './infra/store';
import { createSubscriptionLoader } from './infra/cache';
import { fetchSubscriptionUserInfo } from './infra/http';
import type { CoreDeps } from './core/convert';
import { createConvertRoutes } from './routes/convert';
import { createShortLinkRoutes } from './routes/short-link';
import { createRenderClient } from './do/client';
import { textResponse, msg } from './routes/helpers';

export type { AppEnv } from './context';
// DO 类必须从入口模块导出（wrangler durable_objects 绑定按类名解析）。
export { RenderDO } from './do/render';

/** 可注入的依赖覆盖（测试用假实现；生产路径走 infra 真实实现）。 */
export interface AppOverrides {
  loadSubscription?: CoreDeps['loadSubscription'];
  fetchSubscriptionUserInfo?: CoreDeps['fetchSubscriptionUserInfo'];
}

/** globalThis.caches.default 的安全访问（vitest 的 node 环境无 caches 全局）。
 * 注意：match/put/delete 在 Cache（caches.default）上，不在 CacheStorage（caches）上。 */
function getGlobalCache(): CacheLike | undefined {
  return typeof caches !== 'undefined' && caches.default
    ? (caches.default as unknown as CacheLike)
    : undefined;
}

export function createApp(overrides: AppOverrides = {}): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  // 请求日志中间件（对应 Go middleware.ZapLogger）+ 请求级上下文构建
  app.use('*', async (c, next) => {
    const startTime = Date.now();
    let logger: Logger = createLogger('info');

    try {
      const config = loadConfig(c.env);
      logger = createLogger(config.logLevel);
      const store: ShortLinkStore | null = c.env.DB ? createD1Store(c.env.DB) : null;
      const coreDeps: CoreDeps = {
        loadSubscription:
          overrides.loadSubscription ??
          createSubscriptionLoader({ caches: getGlobalCache(), debug: logger.debug }),
        fetchSubscriptionUserInfo:
          overrides.fetchSubscriptionUserInfo ?? fetchSubscriptionUserInfo,
        debug: logger.debug,
      };
      // 渲染管线入口：Worker 侧 I/O（loadInputs）在本进程，纯计算渲染在 RenderDO
      const render = createRenderClient(c.env.RENDER_DO);
      c.set('app', { config, logger, store, coreDeps, render });
    } catch (e) {
      // 配置非法（Go 版启动时 panic）；中间件降级为 info 日志，路由返回 500
      c.set('app', { error: e });
    }

    await next();

    const latency = Date.now() - startTime;
    const url = new URL(c.req.url);
    const clientIP =
      c.req.header('cf-connecting-ip') ??
      c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ??
      '';
    logger.info('Request', {
      status: c.res.status,
      method: c.req.method,
      uri: url.pathname + url.search,
      ip: clientIP,
      latency: `${latency}ms`,
    });
  });

  app.route('/', createConvertRoutes());
  app.route('/', createShortLinkRoutes());

  // gin 默认 404 文案（含尾随换行）
  app.notFound((c) => textResponse(404, '404 page not found\n'));

  // 未捕获异常 → 500（Go 版 panic 会断连接；Workers 上统一返回 500 更稳）
  app.onError((e, c) => {
    const ctx = c.var?.app;
    const logger = ctx && 'logger' in ctx && ctx.logger ? ctx.logger : createLogger('info');
    logger.error('unhandled error', { error: msg(e) });
    return textResponse(500, msg(e));
  });

  return app;
}

const app = createApp();

export default {
  async fetch(request: Request, env: WorkerEnv, ctx: ExecutionContext): Promise<Response> {
    return app.fetch(request, env, ctx);
  },
};
