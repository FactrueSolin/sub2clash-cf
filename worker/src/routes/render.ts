// 渲染响应组装：/convert/:config 与 /s/:id 共用（docs/worker-do-render-plan.md §4 方案一）。
//
// 顺序：Worker 侧 I/O（模板选择 + loadInputs）→ DO 侧纯计算渲染 → 单订阅 userinfo HEAD
// → 组装 200 响应。HTTP 契约与现状逐字一致：
// - loadInputs / 渲染调用抛错 → 500 + 错误文案
// - RenderResult kind='build' → 500 + 错误文案
// - RenderResult kind='marshal' → 500 + 'YAML序列化失败: ' 前缀

import type { WorkerConfig } from '../infra/config';
import type { CoreDeps } from '../core/convert';
import { loadInputs } from '../core/convert';
import { CLASH, CLASH_META, type ConvertConfig } from '../core/model/convert-config';
import type { RenderFn } from '../do/types';
import { textResponse, msg } from './helpers';

/** 渲染路由需要的上下文（AppContext 的成功分支结构上满足它）。 */
export interface RenderResponseContext {
  config: WorkerConfig;
  coreDeps: CoreDeps;
  render: RenderFn;
}

export async function renderSubscriptionResponse(
  ctx: RenderResponseContext,
  query: ConvertConfig,
): Promise<Response> {
  let template = '';
  if (query.clashType === CLASH) {
    template = ctx.config.clashTemplate;
  } else if (query.clashType === CLASH_META) {
    template = ctx.config.metaTemplate;
  }

  // 1. Worker 侧 I/O：模板文本 + 订阅文本
  let inputs;
  try {
    inputs = await loadInputs(
      query,
      template,
      ctx.config.cacheExpire,
      ctx.config.requestRetryTimes,
      ctx.coreDeps,
    );
  } catch (e) {
    return textResponse(500, msg(e));
  }

  // 2. DO 侧纯计算渲染（含 nodeList 分支与最终序列化）
  let result;
  try {
    result = await ctx.render({
      clashType: query.clashType,
      config: query,
      templateText: inputs.templateText,
      subscriptionTexts: inputs.subscriptionTexts,
    });
  } catch (e) {
    return textResponse(500, msg(e));
  }
  if (!result.ok) {
    if (result.kind === 'marshal') {
      return textResponse(500, 'YAML序列化失败: ' + result.message);
    }
    return textResponse(500, result.message);
  }

  // 3. 单订阅时才 HEAD 拉 subscription-userinfo，成功才透传
  const extraHeaders: Record<string, string> = {};
  if (query.subscriptions !== null && query.subscriptions.length === 1) {
    try {
      const userInfoHeader = await ctx.coreDeps.fetchSubscriptionUserInfo(
        query.subscriptions[0],
        'clash',
        ctx.config.requestRetryTimes,
      );
      extraHeaders['subscription-userinfo'] = userInfoHeader;
    } catch {
      // Go：err != nil 时不透传，静默忽略
    }
  }

  return textResponse(200, result.body, extraHeaders);
}
