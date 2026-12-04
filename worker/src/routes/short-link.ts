// 对应 Go server/handler/short_link.go：短链接 CRUD。
//
// 状态码契约（逐条对齐 Go 版，含两处“反直觉”细节）：
// - GET /s/:id 与 GET /short/:id：不存在 → 401；空 password 的短链跳过密码校验
// - DELETE /short/:id：不存在 → 400（不是 401！）；密码严格相等（无空密码豁免）
// - POST /short：自定义 ID 已存在 → 400 “短链已存在”；自动生成 ID 碰撞循环
// - PUT /short：密码验证失败 → 401 “短链不存在或密码错误”

import { Hono } from 'hono';
import type { AppContext, AppEnv } from '../context';
import { randomString } from '../core/utils/random';
import {
  serializeConvertConfig,
  deserializeConvertConfig,
  CLASH,
  CLASH_META,
  type ConvertConfig,
} from '../core/model/convert-config';
import { buildSub } from '../core/convert';
import { textResponse, jsonResponse, msg } from './helpers';

interface ShortLinkBody {
  config?: unknown;
  password?: unknown;
  id?: unknown;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** 对应 Go generateUniqueHash：随机 ID 碰撞循环。 */
async function generateUniqueHash(
  length: number,
  exists: (id: string) => Promise<boolean>,
): Promise<string> {
  for (;;) {
    const hash = randomString(length);
    if (!(await exists(hash))) {
      return hash;
    }
  }
}

export function createShortLinkRoutes(): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  // POST /short：生成短链（对应 GenerateLinkHandler）
  app.post('/short', async (c) => {
    const ctx = c.var.app;
    if ('error' in ctx) {
      return textResponse(500, msg(ctx.error));
    }
    const { config, store } = ctx;
    if (!store) {
      return textResponse(500, '数据库错误');
    }

    let body: unknown;
    try {
      body = await c.req.json();
    } catch (e) {
      // Go：ShouldBind JSON 解析失败 → “参数错误: <json 错误>”（文案为近似，行为一致）
      return textResponse(400, '参数错误: ' + msg(e));
    }
    if (!isPlainObject(body)) {
      return textResponse(400, '参数错误: json: cannot unmarshal into shortLinkGenRequset');
    }
    const params = body as ShortLinkBody;

    // gin binding:"required" 对 Config 的校验（近似文案）
    if (params.config === undefined || params.config === null || !isPlainObject(params.config)) {
      return textResponse(
        400,
        "参数错误: Error:Field validation for 'Config' failed on the 'required' tag",
      );
    }

    let queryConfig: ConvertConfig;
    try {
      queryConfig = deserializeConvertConfig(params.config);
    } catch (e) {
      return textResponse(400, '参数错误: ' + msg(e));
    }

    const rawPassword = typeof params.password === 'string' ? params.password : '';
    const rawId = typeof params.id === 'string' ? params.id : '';

    let id: string;
    let password: string;

    if (rawId !== '') {
      // 检查自定义ID是否已存在
      let exists: boolean;
      try {
        exists = await store.exists(rawId);
      } catch {
        return textResponse(500, '数据库错误');
      }
      if (exists) {
        return textResponse(400, '短链已存在');
      }
      id = rawId;
      password = rawPassword;
    } else {
      // 自动生成短链ID和密码
      try {
        id = await generateUniqueHash(config.shortLinkLength, (hash) => store.exists(hash));
      } catch {
        return textResponse(500, '生成短链失败');
      }
      password = rawPassword === '' ? randomString(8) : rawPassword;
    }

    try {
      await store.create({
        id,
        config: JSON.stringify(serializeConvertConfig(queryConfig)),
        password,
        last_request_time: 0,
      });
    } catch {
      return textResponse(500, '数据库错误');
    }

    return jsonResponse(200, { id, password });
  });

  // PUT /short：更新短链配置（对应 UpdateLinkHandler）
  app.put('/short', async (c) => {
    const ctx = c.var.app;
    if ('error' in ctx) {
      return textResponse(500, msg(ctx.error));
    }
    const { store } = ctx;
    if (!store) {
      return textResponse(500, '数据库错误');
    }

    let body: unknown;
    try {
      body = await c.req.json();
    } catch (e) {
      return textResponse(400, '参数错误: ' + msg(e));
    }
    if (!isPlainObject(body)) {
      return textResponse(400, '参数错误: json: cannot unmarshal into shortLinkUpdateRequest');
    }
    const params = body as ShortLinkBody;

    // gin validator：Config/Password/ID 均 required（按结构体字段顺序报第一个失败）
    for (const [field, value] of [
      ['Config', params.config],
      ['Password', params.password],
      ['ID', params.id],
    ] as const) {
      const missing =
        value === undefined ||
        value === null ||
        (field !== 'Config' && typeof value !== 'string');
      if (missing) {
        return textResponse(
          400,
          `参数错误: Error:Field validation for '${field}' failed on the 'required' tag`,
        );
      }
    }

    const paramsId = params.id as string;
    const paramsPassword = params.password as string;

    let existingLink;
    try {
      existingLink = await store.findByID(paramsId);
    } catch {
      // Go：FindShortLinkByID 出错（含不存在）→ 401
      return textResponse(401, '短链不存在或密码错误');
    }
    if (!existingLink) {
      return textResponse(401, '短链不存在或密码错误');
    }
    if (existingLink.password !== paramsPassword) {
      return textResponse(401, '短链不存在或密码错误');
    }

    let queryConfig: ConvertConfig;
    try {
      queryConfig = deserializeConvertConfig(params.config);
    } catch (e) {
      return textResponse(400, '参数错误: ' + msg(e));
    }

    const jsonData = JSON.stringify(serializeConvertConfig(queryConfig));
    try {
      await store.update(paramsId, 'config', jsonData);
    } catch {
      return textResponse(500, '数据库错误');
    }

    return textResponse(200, '短链更新成功');
  });

  // GET /s/:id：短链 → 完整 YAML（对应 GetRawConfHandler）
  app.get('/s/:id', async (c) => {
    const ctx = c.var.app;
    if ('error' in ctx) {
      return textResponse(500, msg(ctx.error));
    }
    const { config, store, coreDeps } = ctx;
    if (!store) {
      return textResponse(500, '数据库错误');
    }

    const id = c.req.param('id');
    const password = c.req.query('password') ?? '';

    if (id.trim() === '') {
      return textResponse(400, '参数错误');
    }

    let shortLink;
    try {
      shortLink = await store.findByID(id);
    } catch {
      return textResponse(401, '短链不存在或密码错误');
    }
    if (!shortLink) {
      return textResponse(401, '短链不存在或密码错误');
    }

    let shortLinkConfig: ConvertConfig;
    try {
      shortLinkConfig = deserializeConvertConfig(JSON.parse(shortLink.config));
    } catch {
      // Go：gorm serializer 反序列化失败 → Find 错误 → 401
      return textResponse(401, '短链不存在或密码错误');
    }

    if (shortLink.password !== '' && shortLink.password !== password) {
      return textResponse(401, '短链不存在或密码错误');
    }

    try {
      await store.update(shortLink.id, 'last_request_time', Math.floor(Date.now() / 1000));
    } catch {
      return textResponse(500, '数据库错误');
    }

    let template = '';
    if (shortLinkConfig.clashType === CLASH) {
      template = config.clashTemplate;
    } else if (shortLinkConfig.clashType === CLASH_META) {
      template = config.metaTemplate;
    }

    let sub;
    try {
      sub = await buildSub(
        shortLinkConfig.clashType,
        shortLinkConfig,
        template,
        config.cacheExpire,
        config.requestRetryTimes,
        coreDeps,
      );
    } catch (e) {
      return textResponse(500, msg(e));
    }

    const extraHeaders: Record<string, string> = {};
    if (shortLinkConfig.subscriptions !== null && shortLinkConfig.subscriptions.length === 1) {
      try {
        const userInfoHeader = await coreDeps.fetchSubscriptionUserInfo(
          shortLinkConfig.subscriptions[0],
          'clash',
          config.requestRetryTimes,
        );
        extraHeaders['subscription-userinfo'] = userInfoHeader;
      } catch {
        // 静默忽略（Go 同款）
      }
    }

    try {
      const body = shortLinkConfig.nodeList
        ? sub.marshalNodeListYAML()
        : sub.marshalYAML();
      return textResponse(200, body, extraHeaders);
    } catch (e) {
      return textResponse(500, 'YAML序列化失败: ' + msg(e));
    }
  });

  // GET /short/:id：短链 → 配置 JSON（对应 GetRawConfUriHandler）
  app.get('/short/:id', async (c) => {
    const ctx = c.var.app;
    if ('error' in ctx) {
      return textResponse(500, msg(ctx.error));
    }
    const { store } = ctx;
    if (!store) {
      return textResponse(500, '数据库错误');
    }

    const id = c.req.param('id');
    const password = c.req.query('password') ?? '';

    if (id.trim() === '') {
      return textResponse(400, '参数错误');
    }

    let shortLink;
    try {
      shortLink = await store.findByID(id);
    } catch {
      return textResponse(401, '短链不存在或密码错误');
    }
    if (!shortLink) {
      return textResponse(401, '短链不存在或密码错误');
    }

    let shortLinkConfig: ConvertConfig;
    try {
      shortLinkConfig = deserializeConvertConfig(JSON.parse(shortLink.config));
    } catch {
      return textResponse(401, '短链不存在或密码错误');
    }

    if (shortLink.password !== '' && shortLink.password !== password) {
      return textResponse(401, '短链不存在或密码错误');
    }

    return jsonResponse(200, serializeConvertConfig(shortLinkConfig));
  });

  // DELETE /short/:id（对应 DeleteShortLinkHandler）
  // 注意：不存在 → 400（Go 版同款，区别于 GET 的 401）；密码严格相等，无空密码豁免
  app.delete('/short/:id', async (c) => {
    const ctx = c.var.app;
    if ('error' in ctx) {
      return textResponse(500, msg(ctx.error));
    }
    const { store } = ctx;
    if (!store) {
      return textResponse(500, '数据库错误');
    }

    const id = c.req.param('id');
    const password = c.req.query('password') ?? '';

    let shortLink;
    try {
      shortLink = await store.findByID(id);
    } catch {
      return textResponse(400, '短链不存在或密码错误');
    }
    if (!shortLink) {
      return textResponse(400, '短链不存在或密码错误');
    }
    if (shortLink.password !== password) {
      return textResponse(401, '短链不存在或密码错误');
    }

    try {
      await store.delete(id);
    } catch {
      // Go 版此处 c.String(500, "删除失败", err) 会产生 "删除失败%!(EXTRA …)" 尾随垃圾；
      // TS 版只输出 “删除失败”（见容差清单）
      return textResponse(500, '删除失败');
    }

    // Go：成功路径不写响应体，gin 默认 200 空响应
    return new Response(null, { status: 200 });
  });

  return app;
}
