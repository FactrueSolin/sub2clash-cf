// 对应 Go common/request.go（resty 客户端）+ common/sub.go 的 FetchSubscriptionUserInfo。
//
// 重试语义对齐 resty v3.0.0-beta.3 的默认条件（已从该版本 retry.go 源码核实）：
// - 网络错误（临时性错误才重试；JS fetch 无法区分，近似为全部重试，见容差清单）
// - HTTP 429、≥500（排除 501）、状态码 0
// - 指数退避 + 抖动（100ms–2000ms），尊重 Retry-After
// - 仅幂等方法（本服务只用 GET/HEAD，天然满足）
// 注意：Go 版不检查状态码——非 2xx 响应体照常返回（错误页会被当作订阅内容），
// TS 版同样不检查。

import { newNetworkRequestError, newNetworkResponseError } from '../core/errors';
import { assertPublicUrl, OutboundBlockedError } from './ssrf';

const MIN_WAIT_MS = 100;
const MAX_WAIT_MS = 2000;

function retryWaitMs(attempt: number, retryAfter: string | null): number {
  // 尊重 Retry-After（秒或 HTTP 日期）
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.min(seconds * 1000, MAX_WAIT_MS * 4);
    }
    const date = Date.parse(retryAfter);
    if (!Number.isNaN(date)) {
      return Math.max(0, Math.min(date - Date.now(), MAX_WAIT_MS * 4));
    }
  }
  // 封顶指数退避 + 抖动（resty 默认策略的近似）
  const base = Math.min(MIN_WAIT_MS * 2 ** attempt, MAX_WAIT_MS);
  return base + Math.floor(Math.random() * (base / 2));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 重定向上限，对齐上游 validateRedirectTarget 的 `len(via) >= 10`。 */
const MAX_REDIRECTS = 10;

function isRedirectStatus(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

/** 把重定向 Location 按当前 URL 解析为绝对 URL（标准 RFC 解析；此路径非 parity 关键，可用 WHATWG URL）。 */
function resolveRedirect(currentUrl: string, location: string): string {
  try {
    return new URL(location, currentUrl).toString();
  } catch {
    throw new OutboundBlockedError('', 'invalid redirect Location');
  }
}

/**
 * 拉取 URL，手动跟随重定向并对每一跳经 SSRF 守卫复验（对齐上游 validateRedirectTarget：
 * 逐跳校验 + 最多 10 跳）。初始 URL 已由调用方校验。被拦目标抛 OutboundBlockedError（不重试）。
 * 注：与 fetch 自动跟随不同，此处各跳保持原方法（sub2clash 仅用 GET/HEAD；303 转 GET 的
 * 罕见场景未特殊处理，见计划 §3.3）。
 */
async function fetchFollowingRedirects(url: string, init: RequestInit): Promise<Response> {
  let currentUrl = url;
  for (let hops = 0; ; hops++) {
    const resp = await fetch(currentUrl, { ...init, redirect: 'manual' });
    if (!isRedirectStatus(resp.status)) {
      return resp;
    }
    const location = resp.headers.get('location');
    if (location === null || location === '') {
      return resp; // 3xx 无 Location：按原样返回
    }
    if (hops >= MAX_REDIRECTS) {
      throw new OutboundBlockedError('', `stopped after ${MAX_REDIRECTS} redirects`);
    }
    const nextUrl = resolveRedirect(currentUrl, location);
    assertPublicUrl(nextUrl); // 逐跳复验；可能抛 OutboundBlockedError
    currentUrl = nextUrl;
  }
}

/** 对应 resty.SetRetryCount(n)：首次尝试 + 最多 n 次重试。
 *  出站目标先经 SSRF 守卫校验（对齐上游 v1.1.5，见 docs/worker-ssrf-upgrade-plan.md）；
 *  被拦目标与重定向上限错误直接抛出、不进重试。 */
export async function fetchWithRetry(
  url: string,
  init: RequestInit,
  retryTimes: number,
): Promise<Response> {
  assertPublicUrl(url);
  let lastError: unknown;
  for (let attempt = 0; attempt <= retryTimes; attempt++) {
    try {
      const resp = await fetchFollowingRedirects(url, init);
      const status = resp.status;
      const shouldRetry =
        status === 429 || (status >= 500 && status !== 501);
      if (shouldRetry && attempt < retryTimes) {
        await sleep(retryWaitMs(attempt, resp.headers.get('retry-after')));
        continue;
      }
      return resp;
    } catch (e) {
      if (e instanceof OutboundBlockedError) throw e; // 策略拦截/重定向上限：不重试
      lastError = e;
      if (attempt < retryTimes) {
        await sleep(retryWaitMs(attempt, null));
        continue;
      }
      throw e;
    }
  }
  throw lastError;
}

/**
 * 对应 Go FetchSubscriptionUserInfo：HEAD 请求取 subscription-userinfo 响应头。
 * 错误文案与 Go 版一致；调用方（convert/s 路由）忽略错误，仅成功时透传响应头。
 */
export async function fetchSubscriptionUserInfo(
  url: string,
  userAgent: string,
  retryTimes: number,
): Promise<string> {
  let resp: Response;
  try {
    resp = await fetchWithRetry(
      url,
      { method: 'HEAD', headers: { 'User-Agent': userAgent } },
      retryTimes,
    );
  } catch (e) {
    throw newNetworkRequestError(url, e);
  }
  const userInfo = resp.headers.get('subscription-userinfo');
  if (userInfo !== null && userInfo !== '') {
    return userInfo;
  }
  throw newNetworkResponseError('subscription-userinfo header not found');
}
