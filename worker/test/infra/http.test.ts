// fetchWithRetry：SSRF 守卫 + 重定向逐跳复验测试（stub 全局 fetch，不打真实网络）。

import { describe, it, expect, vi, afterEach } from 'vitest';
import { fetchWithRetry } from '../../src/infra/http';
import { OutboundBlockedError } from '../../src/infra/ssrf';

function redirectResp(location: string): Response {
  return new Response(null, { status: 302, headers: { location } });
}

describe('fetchWithRetry — SSRF 守卫', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('被拦初始 URL 在调用 fetch 前即抛错', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(fetchWithRetry('http://127.0.0.1/sub', {}, 0)).rejects.toThrow(OutboundBlockedError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('公网 URL 正常透传返回响应', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('ok', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const resp = await fetchWithRetry('https://example.com/sub', {}, 0);
    expect(resp.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('fetchWithRetry — 重定向逐跳复验', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('跟随重定向到公网 URL', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(redirectResp('https://example.com/final'))
      .mockResolvedValueOnce(new Response('ok', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const resp = await fetchWithRetry('https://example.com/start', {}, 0);
    expect(resp.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toBe('https://example.com/final');
  });

  it('重定向到私网 IP 被拦', async () => {
    const fetchMock = vi.fn().mockResolvedValue(redirectResp('http://127.0.0.1/meta'));
    vi.stubGlobal('fetch', fetchMock);
    await expect(fetchWithRetry('https://example.com/start', {}, 0)).rejects.toThrow(OutboundBlockedError);
  });

  it('被拦重定向不重试', async () => {
    const fetchMock = vi.fn().mockResolvedValue(redirectResp('http://169.254.169.254/meta'));
    vi.stubGlobal('fetch', fetchMock);
    await expect(fetchWithRetry('https://example.com/start', {}, 3)).rejects.toThrow(OutboundBlockedError);
    expect(fetchMock).toHaveBeenCalledTimes(1); // 被拦 → 不重试
  });

  it('重定向循环封顶 10 跳', async () => {
    const fetchMock = vi.fn().mockImplementation(() =>
      Promise.resolve(redirectResp('https://example.com/loop')),
    );
    vi.stubGlobal('fetch', fetchMock);
    await expect(fetchWithRetry('https://example.com/start', {}, 0)).rejects.toThrow(
      /stopped after 10 redirects/,
    );
  });
});
