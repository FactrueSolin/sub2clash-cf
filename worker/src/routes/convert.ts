// 对应 Go server/handler/convert.go：GET /convert/:config。
//
// 契约（docs/refactor-cloudflare-workers.md §4.4）：
// - 参数/构建错误 → 400/500 + text/plain 错误文案（前端直接展示）
// - 单订阅时 HEAD 拉 subscription-userinfo，成功才透传响应头
// - nodeList 模式 → 仅含 proxies 的 YAML；否则整棵模板树
// 渲染管线入口已拆为 Worker（loadInputs）+ DO（renderSub），见 routes/render.ts。

import { Hono } from 'hono';
import type { AppEnv } from '../context';
import { parseConvertQuery } from '../core/model/convert-config';
import { renderSubscriptionResponse } from './render';
import { textResponse, msg } from './helpers';

export function createConvertRoutes(): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get('/convert/:config', async (c) => {
    const ctx = c.var.app;
    if ('error' in ctx) {
      return textResponse(500, msg(ctx.error));
    }

    let query;
    try {
      query = parseConvertQuery(c.req.param('config'));
    } catch (e) {
      return textResponse(400, msg(e));
    }

    return renderSubscriptionResponse(ctx, query);
  });

  return app;
}
