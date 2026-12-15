// RenderDO：模板渲染管线的 Durable Object 壳（docs/worker-do-render-plan.md §4 方案一）。
//
// 薄壳：只做 renderSub + marshal（nodeList 分支），并按阶段把异常转为 RenderResult。
// 零状态（不读写 ctx.storage）、零出站 fetch → hibernation / eviction 无副作用。
//
// 必须 extends `cloudflare:workers` 的 DurableObject：线上 workerd 的 RPC 分发要求
// 类继承该基类（不继承时本地 wrangler dev 能跑，但线上调用报
// “does not support RPC, because its class was not declared with extends DurableObject”）。
// vitest（node 环境）无此模块，由 vitest.config.ts 的 alias 指向 test/stubs/cloudflare-workers.ts。

import { DurableObject } from 'cloudflare:workers';
import { renderSub } from '../core/convert';
import { loadConfig, type WorkerEnv } from '../infra/config';
import { createLogger, type Logger } from '../infra/logger';
import type { RenderRequest, RenderResult } from './types';

function msg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export class RenderDO extends DurableObject<WorkerEnv> {
  private readonly log: Logger;

  constructor(ctx: DurableObjectState, env: WorkerEnv) {
    super(ctx, env);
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
