// 对应 Go server/handler/convert.go：GET /convert/:config。
//
// 契约（docs/refactor-cloudflare-workers.md §4.4）：
// - 参数/构建错误 → 400/500 + text/plain 错误文案（前端直接展示）
// - 单订阅时 HEAD 拉 subscription-userinfo，成功才透传响应头
// - nodeList 模式 → 仅含 proxies 的 YAML；否则整棵模板树

import { Hono } from 'hono';
import type { AppContext, AppEnv } from '../context';
import { parseConvertQuery, CLASH, CLASH_META } from '../core/model/convert-config';
import { buildSub } from '../core/convert';
import { textResponse, msg } from './helpers';

export function createConvertRoutes(): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get('/convert/:config', async (c) => {
    const ctx = c.var.app;
    if ('error' in ctx) {
      return textResponse(500, msg(ctx.error));
    }
    const { config, coreDeps } = ctx;

    let query;
    try {
      query = parseConvertQuery(c.req.param('config'));
    } catch (e) {
      return textResponse(400, msg(e));
    }

    let template = '';
    if (query.clashType === CLASH) {
      template = config.clashTemplate;
    } else if (query.clashType === CLASH_META) {
      template = config.metaTemplate;
    }

    let sub;
    try {
      sub = await buildSub(query.clashType, query, template, config.cacheExpire, config.requestRetryTimes, coreDeps);
    } catch (e) {
      return textResponse(500, msg(e));
    }

    const extraHeaders: Record<string, string> = {};
    if (query.subscriptions !== null && query.subscriptions.length === 1) {
      try {
        const userInfoHeader = await coreDeps.fetchSubscriptionUserInfo(
          query.subscriptions[0],
          'clash',
          config.requestRetryTimes,
        );
        extraHeaders['subscription-userinfo'] = userInfoHeader;
      } catch {
        // Go：err != nil 时不透传，静默忽略
      }
    }

    try {
      const body = query.nodeList ? sub.marshalNodeListYAML() : sub.marshalYAML();
      return textResponse(200, body, extraHeaders);
    } catch (e) {
      return textResponse(500, 'YAML序列化失败: ' + msg(e));
    }
  });

  return app;
}
