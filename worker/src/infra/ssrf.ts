// SSRF 守卫：拦截出站订阅/模板/user-info 请求中的非公网目标。
//
// 对齐上游 v1.1.5（bestnite/sub2clash common/request.go）的校验语义，并适配
// Cloudflare Workers（方案见 docs/worker-ssrf-upgrade-plan.md）：
// - Workers 无自定义 transport/dialer、无 DNS API，无法移植 Go 的“拨号时校验解析后 IP”；
//   此处做语法级校验，“主机名解析到私网 IP”的场景交给 Cloudflare 平台连接层兜底（§3.5）。
// - 纯函数、无平台依赖；URL 解析复用 go-url.ts（Go net/url 兼容，见
//   docs/refactor-cloudflare-workers.md §4.8#1），与 Go netip/net/url 语义对齐。

import { goParseRequestURI } from '../core/parser/go-url';

/**
 * 出站目标被守卫拒绝时抛出。不可重试（fetchWithRetry 据此区分网络错误）。
 * host 已脱敏（不含 userinfo/密码/query）；reason 说明拦截原因。
 */
export class OutboundBlockedError extends Error {
  readonly host: string;
  readonly reason: string;
  constructor(host: string, reason: string, cause?: unknown) {
    const causeText =
      cause === undefined || cause === null
        ? ''
        : `: ${cause instanceof Error ? cause.message : String(cause)}`;
    const target = host !== '' ? `: ${host}` : '';
    super(`outbound request target is not allowed${target} (${reason})${causeText}`);
    this.name = 'OutboundBlockedError';
    this.host = host;
    this.reason = reason;
  }
}

// --- IPv4 / IPv6 解析与分类（对齐 Go netip 语义） ---

/**
 * 解析 IPv4 点分十进制为 32 位无符号数；非法返回 null。
 * 严格：4 段十进制 0-255、无前导零（对齐 Go netip，防 0177.0.0.1 八进制绕过）。
 */
function parseIPv4(s: string): number | null {
  const parts = s.split('.');
  if (parts.length !== 4) return null;
  let num = 0;
  for (const part of parts) {
    if (part.length === 0 || part.length > 3) return null;
    if (part.length > 1 && part[0] === '0') return null; // 拒绝前导零
    for (let i = 0; i < part.length; i++) {
      const c = part.charCodeAt(i);
      if (c < 48 || c > 57) return null;
    }
    const v = parseInt(part, 10);
    if (v > 255) return null;
    num = num * 256 + v;
  }
  return num >>> 0;
}

/** 把 IPv6 某一段（可能含尾部 IPv4）拆成 16 位组；非法返回 null。 */
function splitIPv6Groups(part: string): number[] | null {
  if (part === '') return [];
  const tokens = part.split(':');
  const groups: number[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok === '') return null; // 空段（如 "a:b:"）非法
    if (tok.includes('.')) {
      // 尾部 IPv4（如 ::ffff:1.2.3.4），必须是最后一个 token
      if (i !== tokens.length - 1) return null;
      const v4 = parseIPv4(tok);
      if (v4 === null) return null;
      groups.push((v4 >>> 16) & 0xffff);
      groups.push(v4 & 0xffff);
    } else {
      if (tok.length > 4 || !/^[0-9a-fA-F]+$/.test(tok)) return null;
      groups.push(parseInt(tok, 16));
    }
  }
  return groups;
}

/** 解析 IPv6 为 8 个 16 位组；非法返回 null。处理 :: 压缩与 ::ffff:a.b.c.d。 */
function parseIPv6(s: string): number[] | null {
  const dd = s.indexOf('::');
  if (dd === -1) {
    const groups = splitIPv6Groups(s);
    if (groups === null || groups.length !== 8) return null;
    return groups;
  }
  if (s.indexOf('::', dd + 1) !== -1) return null; // 多个 :: 非法
  const [left, right] = [s.slice(0, dd), s.slice(dd + 2)];
  const leftGroups = splitIPv6Groups(left);
  const rightGroups = splitIPv6Groups(right);
  if (leftGroups === null || rightGroups === null) return null;
  const total = leftGroups.length + rightGroups.length;
  if (total > 8) return null; // :: 至少压缩一组，总组数 ≤ 8（:: 本身 total=0 合法）
  const groups: number[] = [];
  for (const g of leftGroups) groups.push(g);
  for (let i = 0; i < 8 - total; i++) groups.push(0);
  for (const g of rightGroups) groups.push(g);
  return groups;
}

/** IPv4 分类：返回拦截原因；公网返回 null。对齐 Go isPublicAddr 的判定面。 */
function classifyIPv4(num: number): string | null {
  const b0 = (num >>> 24) & 0xff;
  const b1 = (num >>> 16) & 0xff;
  if (b0 === 0) return 'unspecified'; // 0.0.0.0/8
  if (b0 === 127) return 'loopback'; // 127.0.0.0/8
  if (b0 === 10) return 'private'; // 10.0.0.0/8
  if (b0 === 172 && b1 >= 16 && b1 <= 31) return 'private'; // 172.16.0.0/12
  if (b0 === 192 && b1 === 168) return 'private'; // 192.168.0.0/16
  if (b0 === 169 && b1 === 254) return 'link-local'; // 169.254.0.0/16（含云 metadata）
  if (b0 === 100 && b1 >= 64 && b1 <= 127) return 'cgnat'; // 100.64.0.0/10
  if (b0 >= 224 && b0 <= 239) return 'multicast'; // 224.0.0.0/4
  if (b0 === 198 && (b1 === 18 || b1 === 19)) return 'benchmark'; // 198.18.0.0/15
  return null; // 其余（含 TEST-NET 192.0.2.0/24 等）与 Go 一致放行
}

/** IPv6 分类：返回拦截原因；公网返回 null。 */
function classifyIPv6(groups: number[]): string | null {
  // IPv4-mapped（::ffff:a.b.c.d）→ 归一为 IPv4 再判（对齐 Go Unmap）
  if (
    groups[0] === 0 && groups[1] === 0 && groups[2] === 0 &&
    groups[3] === 0 && groups[4] === 0 && groups[5] === 0xffff
  ) {
    const v4 = ((groups[6] << 16) | groups[7]) >>> 0;
    const reason = classifyIPv4(v4);
    return reason === null ? null : `ipv4-mapped ${reason}`;
  }
  if (groups.every((g) => g === 0)) return 'unspecified'; // ::
  if (groups[7] === 1 && groups.slice(0, 7).every((g) => g === 0)) return 'loopback'; // ::1
  if ((groups[0] & 0xff00) === 0xff00) return 'multicast'; // ff00::/8
  if ((groups[0] & 0xffc0) === 0xfe80) return 'link-local'; // fe80::/10
  if ((groups[0] & 0xfe00) === 0xfc00) return 'private'; // fc00::/7（ULA）
  return null; // 其余全局单播（2000::/3 等）放行
}

/**
 * 若 host 是「非公网 IP 字面量」返回拦截原因；公网 IP 或非 IP 主机名返回 null。
 * 非 IP 主机名无法在语法层判定（交给平台解析兜底）。
 */
function classifyHost(host: string): string | null {
  const v4 = parseIPv4(host);
  if (v4 !== null) return classifyIPv4(v4);
  if (host.includes(':')) {
    const v6 = parseIPv6(host);
    if (v6 !== null) return classifyIPv6(v6);
    return 'invalid IP literal'; // 形似 IPv6 但非法
  }
  return null;
}

/** 对应 Go isPublicAddr：host 是否为公网地址（IP 字面量分类；主机名语法层放行）。 */
export function isPublicAddr(host: string): boolean {
  return classifyHost(host) === null;
}

/**
 * 对应 Go validateOutboundURL：校验出站 URL，不安全则抛 OutboundBlockedError。
 * 规则：scheme 须 http/https；拒 userinfo；host 非空；拒 localhost；
 * IP 字面量须为公网（classifyHost）。
 */
export function assertPublicUrl(rawUrl: string): void {
  let parsed;
  try {
    parsed = goParseRequestURI(rawUrl);
  } catch (e) {
    throw new OutboundBlockedError('', 'invalid URL', e);
  }

  if (parsed.scheme !== 'http' && parsed.scheme !== 'https') {
    throw new OutboundBlockedError(parsed.hostname, `unsupported scheme "${parsed.scheme}"`);
  }
  if (parsed.user !== undefined) {
    throw new OutboundBlockedError(parsed.hostname, 'userinfo not allowed');
  }
  const host = parsed.hostname;
  if (host === '') {
    throw new OutboundBlockedError('', 'missing host');
  }
  const lower = host.toLowerCase();
  if (lower === 'localhost' || lower.endsWith('.localhost')) {
    throw new OutboundBlockedError(host, 'loopback');
  }
  const reason = classifyHost(host);
  if (reason !== null) {
    throw new OutboundBlockedError(host, reason);
  }
}
