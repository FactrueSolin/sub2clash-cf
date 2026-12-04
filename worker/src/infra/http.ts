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

/** 对应 resty.SetRetryCount(n)：首次尝试 + 最多 n 次重试。 */
export async function fetchWithRetry(
  url: string,
  init: RequestInit,
  retryTimes: number,
): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retryTimes; attempt++) {
    try {
      const resp = await fetch(url, init);
      const status = resp.status;
      const shouldRetry =
        status === 429 || (status >= 500 && status !== 501);
      if (shouldRetry && attempt < retryTimes) {
        await sleep(retryWaitMs(attempt, resp.headers.get('retry-after')));
        continue;
      }
      return resp;
    } catch (e) {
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
