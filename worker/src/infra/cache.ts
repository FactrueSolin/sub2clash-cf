// 对应 Go common/sub.go 的 LoadSubscription/FetchSubscriptionFromAPI（subs/ 文件缓存）。
//
// 缓存映射（docs/refactor-cloudflare-workers.md §4.4）：
// - 键：https://sub2clash-cache.internal/<sha224hex(订阅 URL)>——与 Go 版对 URL 做
//   sha256.Sum224 做文件名的逻辑一致（注意是 SHA-224，非 SHA-256）
// - TTL：Cache-Control max-age=cache_expire——无 KV 的 60s 下限，精确复刻
//   “mtime + TTL”语义（cache_expire=0 时 max-age=0 → 每次重新拉取，与 Go 一致）
// - refresh=true：跳过读缓存但仍写入（Go 版 FetchSubscriptionFromAPI 总是写文件）
// - Set-Cookie 剥离：Cache API 拒绝缓存含 Set-Cookie 的响应，Go 版文件缓存同样
//   不理会 Cookie

import { sha224Hex } from '../core/utils/sha224';
import type { SubscriptionLoadOptions } from '../core/convert';
import type { CacheLike } from '../context';
import { fetchWithRetry } from './http';

const CACHE_BASE = 'https://sub2clash-cache.internal/';

export interface SubscriptionCacheDeps {
  /** globalThis.caches（Workers 运行时）；测试可传 undefined 跳过缓存。 */
  caches?: CacheLike;
  debug?: (message: string, fields?: Record<string, unknown>) => void;
}

export function createSubscriptionLoader(deps: SubscriptionCacheDeps) {
  return async function loadSubscription(
    url: string,
    opts: SubscriptionLoadOptions,
  ): Promise<string> {
    const cacheKey = CACHE_BASE + sha224Hex(url);

    if (!opts.refresh && deps.caches) {
      try {
        const cached = await deps.caches.match(cacheKey);
        if (cached) {
          return await cached.text();
        }
      } catch (e) {
        deps.debug?.('cache match failed', { url, error: e instanceof Error ? e.message : String(e) });
      }
    }

    const resp = await fetchWithRetry(
      url,
      { headers: { 'User-Agent': opts.userAgent } },
      opts.retryTimes,
    );
    const body = await resp.text();

    if (deps.caches) {
      try {
        const headers = new Headers(resp.headers);
        headers.delete('set-cookie');
        headers.set('cache-control', `max-age=${Math.max(opts.cacheExpire, 0)}`);
        const responseToCache = new Response(body, {
          status: resp.status,
          statusText: resp.statusText,
          headers,
        });
        await deps.caches.put(cacheKey, responseToCache);
      } catch (e) {
        deps.debug?.('cache put failed', { url, error: e instanceof Error ? e.message : String(e) });
      }
    }

    return body;
  };
}
