// Render DO 的 RPC 契约（Worker ↔ Durable Object）。见 docs/worker-do-render-plan.md §5.3。
//
// 分工：
// - Worker 完成全部 I/O（模板文本、订阅文本、缓存、重试、SSRF 守卫）后再调用 DO
// - DO 只做纯计算渲染；错误以数据（RenderResult）返回而非抛异常，
//   HTTP 状态码与文案契约留在路由层（routes/render.ts）

import type { ConvertConfig } from '../core/model/convert-config';

/** Worker → DO：渲染所需全部输入。 */
export interface RenderRequest {
  clashType: number;
  config: ConvertConfig;
  templateText: string;
  /** 订阅文本，与 config.subscriptions 一一对应。 */
  subscriptionTexts: string[];
}

/** DO → Worker：成功为 YAML 文本；失败为错误信息与分类。 */
export type RenderResult =
  | { ok: true; body: string }
  | { ok: false; kind: 'build' | 'marshal'; message: string };

/** Worker 侧渲染调用函数（默认走 RenderDO；测试可注入假实现）。 */
export type RenderFn = (request: RenderRequest) => Promise<RenderResult>;

/** DO 存根最小结构类型（workers-types 版本差异大，自建接口更稳，同 CacheLike）。 */
export interface RenderStubLike {
  render(request: RenderRequest): Promise<RenderResult>;
}

/** DO 绑定最小结构类型（对应 env.RENDER_DO）。 */
export interface RenderNamespaceLike {
  idFromName(name: string): DurableObjectId;
  get(id: DurableObjectId): RenderStubLike;
}
