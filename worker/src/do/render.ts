// RenderDO：模板渲染管线的 Durable Object 壳（docs/worker-do-render-plan.md §4 方案一）。
//
// 薄壳：只做 renderSub + marshal（nodeList 分支），并按阶段把异常转为 RenderResult。
// 零状态（不读写 ctx.storage）、零出站 fetch → hibernation / eviction 无副作用。
//
// 不继承 `cloudflare:workers` 的 DurableObject 基类：workerd 的 DO 约定就是
// constructor(ctx, env) + 公开方法即 RPC 方法（wrangler dev 已验证）；不依赖该模块可让
// vitest（node 环境）直接 import 本类做进程内测试（路由测试用真 RenderDO 充当假 DO，见 §6）。

import { renderSub } from '../core/convert';
import { loadConfig, type WorkerEnv } from '../infra/config';
import { createLogger, type Logger } from '../infra/logger';
import type { RenderRequest, RenderResult } from './types';

function msg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export class RenderDO {
  private readonly log: Logger;

  constructor(_ctx: DurableObjectState, env: WorkerEnv) {
    // 日志级别与 Worker 同源（SUB2CLASH_LOG_LEVEL）
    this.log = createLogger(loadConfig(env).logLevel);
  }

  /** RPC 方法：Worker 侧经 stub.render(request) 调用。 */
  async render(request: RenderRequest): Promise<RenderResult> {
    let sub;
    try {
      sub = renderSub(
        request.clashType,
        request.config,
        {
          templateText: request.templateText,
          subscriptionTexts: request.subscriptionTexts,
        },
        { debug: this.log.debug },
      );
    } catch (e) {
      this.log.debug('render failed', { error: msg(e) });
      return { ok: false, kind: 'build', message: msg(e) };
    }

    try {
      const body = request.config.nodeList ? sub.marshalNodeListYAML() : sub.marshalYAML();
      return { ok: true, body };
    } catch (e) {
      return { ok: false, kind: 'marshal', message: msg(e) };
    }
  }
}
