// Worker 侧的 Render DO 客户端：RenderRequest → 单实例 RenderDO（idFromName）。
//
// 单实例策略见 docs/worker-do-render-plan.md §5.4.2：渲染无状态、缓存留在 Worker，
// 单实例最简；将来需要扩展时把 RENDER_DO_NAME 换成订阅哈希即可分片。
// 绑定缺失时在调用期抛错（而不是在中间件里），只有渲染路由受影响，短链 CRUD 不受连累。

import type { RenderFn, RenderNamespaceLike } from './types';

export const RENDER_DO_NAME = 'sub2clash-render';

export function createRenderClient(namespace: RenderNamespaceLike | undefined): RenderFn {
  return async (request) => {
    if (!namespace) {
      throw new Error('RENDER_DO binding is not configured');
    }
    const stub = namespace.get(namespace.idFromName(RENDER_DO_NAME));
    return await stub.render(request);
  };
}
