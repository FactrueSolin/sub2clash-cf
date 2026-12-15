// vitest（node）运行时替身：仅提供 RenderDO 继承所需的 DurableObject 基类空壳。
// 生产运行时由 workerd 提供真实模块（类型由 @cloudflare/workers-types 声明）。
// 由 vitest.config.ts 的 resolve.alias 映射 'cloudflare:workers' 到本文件。

export abstract class DurableObject<Env = unknown> {
  protected ctx: DurableObjectState;
  protected env: Env;

  constructor(ctx: DurableObjectState, env: Env) {
    this.ctx = ctx;
    this.env = env;
  }
}
