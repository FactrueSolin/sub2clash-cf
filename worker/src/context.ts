// 请求级上下文与 Hono 环境类型：中间件、路由工厂、入口共用（避免循环导入）。

import type { WorkerConfig, WorkerEnv } from './infra/config';
import type { Logger } from './infra/logger';
import type { ShortLinkStore } from './infra/store';
import type { CoreDeps } from './core/convert';
import type { RenderFn } from './do/types';

export type AppContext =
  | {
      config: WorkerConfig;
      logger: Logger;
      store: ShortLinkStore | null;
      coreDeps: CoreDeps;
      render: RenderFn;
      error?: never;
    }
  | { error: unknown; config?: never; logger?: never; store?: never; coreDeps?: never; render?: never };

/** Hono 环境类型：路由工厂与入口共用。 */
export type AppEnv = {
  Bindings: WorkerEnv;
  Variables: { app: AppContext };
};

/** Cache API 的最小结构类型（workers-types 版本差异大，自建接口更稳）。 */
export interface CacheLike {
  match(request: RequestInfo | URL, options?: unknown): Promise<Response | undefined>;
  put(request: RequestInfo | URL, response: Response): Promise<void>;
}
