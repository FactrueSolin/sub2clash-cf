// Go net/url 兼容解析层。
//
// 为什么不用 WHATWG URL：实测两者在代理链接常见形态上行为分歧明显：
// - WHATWG 对 "scheme://user@:port"（空 host）直接抛错；Go 解析成功、Hostname() 返回空，
//   由各 parser 报 "missing server host"（测试契约依赖这一点）
// - WHATWG hostname 保留 IPv6 方括号；Go Hostname() 去括号
// - WHATWG username/password 不做百分号解码；Go parseAuthority 会 unescape
// - WHATWG 对端口 > 65535 抛错；Go 解析成功、由 ParsePort 报范围错误
// 因此这里逐段镜像 Go net/url 的 parse/parseAuthority/parseHost/getScheme/unescape/ParseQuery
// 实现（参照 Go 1.25+ 源码；非 http/https 方案的 host:port 按最后一个冒号切分）。

/** 对应 Go net/url 的解析错误：parse "<url>": <inner>。 */
export class GoUrlError extends Error {
  constructor(rawURL: string, inner: string) {
    super(`parse ${goQuote(rawURL)}: ${inner}`);
    this.name = 'GoUrlError';
  }
}

/** Go strconv.Quote 的近似（双引号 + 转义；对 ASCII 可见字符与 Go 一致）。 */
function goQuote(s: string): string {
  return JSON.stringify(s);
}

export type UnescapeMode = 'query' | 'fragment' | 'userPassword' | 'host';

/** EscapeError：invalid URL escape "<slice>"。 */
function escapeError(slice: string): Error {
  return new Error(`invalid URL escape ${goQuote(slice)}`);
}

function isHex(c: string): boolean {
  return /[0-9a-fA-F]/.test(c);
}

/** host 字面字符合法集（RFC 3986 reg-name + 子分隔符 + ':' + '%'）；其余 <0x80 字符 → InvalidHostError。 */
const HOST_LITERAL_OK = /^[A-Za-z0-9\-._~!$&'()*+,;=:%]*$/;

/**
 * 镜像 Go unescape(s, mode)：%XX 严格解码。
 * - query 模式：'+' → 空格
 * - host 模式：%XX < 0x08（控制字符）拒绝（%25 除外）；字面非法字符 → InvalidHostError
 * - fragment/userPassword：仅 %XX
 * 非法 % 转义 → 抛错（EscapeError）。
 */
export function goUnescape(s: string, mode: UnescapeMode): string {
  let hasPlus = false;
  // 先扫描合法性（Go 的第一趟），再重建
  for (let i = 0; i < s.length; ) {
    const c = s[i];
    if (c === '%') {
      if (i + 2 >= s.length || !isHex(s[i + 1]) || !isHex(s[i + 2])) {
        throw escapeError(s.slice(i, Math.min(i + 3, s.length)));
      }
      if (mode === 'host') {
        const v = parseInt(s.slice(i + 1, i + 3), 16);
        if (v < 8 && s.slice(i, i + 3) !== '%25') {
          throw escapeError(s.slice(i, i + 3));
        }
      }
      i += 3;
    } else if (c === '+') {
      hasPlus = mode === 'query';
      i++;
    } else {
      if ((mode === 'host') && s[i] < '\u0080' && !HOST_LITERAL_OK.test(c)) {
        throw new Error(`invalid character ${goQuote(c)} in host name`);
      }
      i++;
    }
  }

  if (!s.includes('%') && !hasPlus) {
    return s;
  }

  // 重建：按字节处理 %XX（Go 按字节），query 模式的 '+' 转空格
  const bytes: number[] = [];
  for (let i = 0; i < s.length; ) {
    const c = s[i];
    if (c === '%') {
      bytes.push(parseInt(s.slice(i + 1, i + 3), 16));
      i += 3;
    } else if (c === '+' && mode === 'query') {
      bytes.push(0x20);
      i++;
    } else {
      const code = s.codePointAt(i) as number;
      if (code < 0x80) {
        bytes.push(code);
      } else if (code < 0x800) {
        bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
      } else if (code < 0x10000) {
        bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
      } else {
        bytes.push(
          0xf0 | (code >> 18),
          0x80 | ((code >> 12) & 0x3f),
          0x80 | ((code >> 6) & 0x3f),
          0x80 | (code & 0x3f),
        );
      }
      i += code > 0xffff ? 2 : 1;
    }
  }
  // Go 保留原始字节；TS 字符串按 UTF-8 解码（非法序列替换为 U+FFFD，容差清单已记录）
  return new TextDecoder().decode(new Uint8Array(bytes));
}

function containsCTL(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x20 || c === 0x7f) return true;
  }
  return false;
}

/** 镜像 Go getScheme：返回 [scheme, rest]；':' 在首位时报 missing protocol scheme。 */
function getScheme(rawURL: string): [string, string] {
  for (let i = 0; i < rawURL.length; i++) {
    const c = rawURL[i];
    if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z')) {
      continue;
    }
    if ((c >= '0' && c <= '9') || c === '+' || c === '-' || c === '.') {
      if (i === 0) {
        return ['', rawURL];
      }
      continue;
    }
    if (c === ':') {
      if (i === 0) {
        throw new Error('missing protocol scheme');
      }
      return [rawURL.slice(0, i), rawURL.slice(i + 1)];
    }
    // 非法字符 → 无 scheme
    return ['', rawURL];
  }
  return ['', rawURL];
}

/** 镜像 Go validOptionalPort：空 或 ':' + 纯数字。 */
function validOptionalPort(port: string): boolean {
  if (port === '') return true;
  if (port[0] !== ':') return false;
  return /^[0-9]*$/.test(port.slice(1));
}

/** 镜像 Go validUserinfo（允许集含 '@'；其余字符非法）。 */
function validUserinfo(s: string): boolean {
  return /^[A-Za-z0-9\-._~!$&'()*+,;=:@%]*$/.test(s);
}

export interface GoUserinfo {
  username: string;
  password: string;
  hasPassword: boolean;
}

export interface GoUrl {
  scheme: string;
  /** u.Host（可能含端口；括号形态保留括号） */
  host: string;
  /** Hostname()：去括号、去端口 */
  hostname: string;
  /** Port()：无端口时为 "" */
  port: string;
  user?: GoUserinfo;
  rawQuery: string;
  /** 已解码 fragment（unescape encodeFragment：仅 %XX，'+' 保留） */
  fragment: string;
}

/** 镜像 Go splitHostPort + Hostname()/Port()。 */
function splitHostPort(hostPort: string): [string, string] {
  let host = hostPort;
  let port = '';
  const colon = host.lastIndexOf(':');
  if (colon !== -1 && validOptionalPort(host.slice(colon))) {
    host = host.slice(0, colon);
    port = hostPort.slice(colon + 1);
  }
  if (host.startsWith('[') && host.endsWith(']')) {
    host = host.slice(1, -1);
  }
  return [host, port];
}

/** 镜像 Go parseHost：返回 u.Host（含端口）；括号形态需为合法 IPv6。 */
function parseHost(scheme: string, host: string): string {
  const openBracketIdx = host.lastIndexOf('[');
  if (openBracketIdx > 0) {
    throw new Error('invalid IP-literal');
  }
  if (openBracketIdx === 0) {
    const closeBracketIdx = host.lastIndexOf(']');
    if (closeBracketIdx < 0) {
      throw new Error("missing ']' in host");
    }
    const colonPort = host.slice(closeBracketIdx + 1);
    if (!validOptionalPort(colonPort)) {
      throw new Error(`invalid port ${goQuote(colonPort)} after host`);
    }
    // IPv6 zone（%25）与合法性校验从略（代理链接不涉及 zone ID；容差清单已记录）
    const hostname = host.slice(openBracketIdx + 1, closeBracketIdx);
    return '[' + goUnescape(hostname, 'host') + ']' + colonPort;
  }

  if (host.includes(':')) {
    // 非 http/https 方案：按最后一个冒号切分（Go 1.25+ 行为）
    const i = host.lastIndexOf(':');
    const colonPort = host.slice(i);
    if (!validOptionalPort(colonPort)) {
      throw new Error(`invalid port ${goQuote(colonPort)} after host`);
    }
  }
  return goUnescape(host, 'host');
}

/** 镜像 Go parseAuthority：userinfo 按最后一个 '@' 切分，密码按第一个 ':'。 */
function parseAuthority(scheme: string, authority: string): { host: string; user?: GoUserinfo } {
  const i = authority.lastIndexOf('@');
  let host: string;
  if (i < 0) {
    host = parseHost(scheme, authority);
    return { host };
  }
  host = parseHost(scheme, authority.slice(i + 1));
  const userinfo = authority.slice(0, i);
  if (!validUserinfo(userinfo)) {
    throw new Error('net/url: invalid userinfo');
  }
  const colonIdx = userinfo.indexOf(':');
  if (colonIdx < 0) {
    return { host, user: { username: goUnescape(userinfo, 'userPassword'), password: '', hasPassword: false } };
  }
  return {
    host,
    user: {
      username: goUnescape(userinfo.slice(0, colonIdx), 'userPassword'),
      password: goUnescape(userinfo.slice(colonIdx + 1), 'userPassword'),
      hasPassword: true,
    },
  };
}

/**
 * 镜像 Go url.Parse（viaRequest=false）：先切 fragment，再解析主体。
 * 解析失败抛 GoUrlError（消息格式与 Go 一致）。
 */
export function goUrlParse(rawURL: string): GoUrl {
  // Parse(): Cut off #frag（第一个 '#'）
  const hashIdx = rawURL.indexOf('#');
  const withoutFragment = hashIdx >= 0 ? rawURL.slice(0, hashIdx) : rawURL;
  const frag = hashIdx >= 0 ? rawURL.slice(hashIdx + 1) : '';

  let url: GoUrl;
  try {
    url = parseBody(rawURL, withoutFragment, false);
  } catch (e) {
    throw new GoUrlError(withoutFragment, e instanceof Error ? e.message : String(e));
  }
  if (frag !== '') {
    try {
      url.fragment = goUnescape(frag, 'fragment');
    } catch (e) {
      throw new GoUrlError(rawURL, e instanceof Error ? e.message : String(e));
    }
  }
  return url;
}

function parseBody(rawURL: string, s: string, viaRequest: boolean): GoUrl {
  if (containsCTL(s)) {
    throw new Error('net/url: invalid control character in URL');
  }
  const [schemeRaw, restAfterScheme] = getScheme(s);
  const scheme = schemeRaw.toLowerCase();
  let rest = restAfterScheme;

  // query：ForceQuery 边缘 + 第一个 '?' 切分
  let rawQuery = '';
  if (rest.endsWith('?') && rest.split('?').length === 2) {
    rest = rest.slice(0, -1); // ForceQuery：RawQuery 保持 ""
  } else {
    const qIdx = rest.indexOf('?');
    if (qIdx >= 0) {
      rawQuery = rest.slice(qIdx + 1);
      rest = rest.slice(0, qIdx);
    }
  }

  const emptyUrl: GoUrl = { scheme, host: '', hostname: '', port: '', rawQuery, fragment: '' };

  if (!rest.startsWith('/')) {
    if (scheme !== '') {
      // Opaque：无 host
      return emptyUrl;
    }
    if (viaRequest) {
      throw new Error('invalid URI for request');
    }
    const firstSegment = rest.split('/', 1)[0] ?? rest;
    if (firstSegment.includes(':')) {
      throw new Error('first path segment in URL cannot contain colon');
    }
    return emptyUrl;
  }

  const hasAuthority =
    (scheme !== '' || (!viaRequest && !rest.startsWith('///'))) && rest.startsWith('//');
  if (hasAuthority) {
    let authority = rest.slice(2);
    const slashIdx = authority.indexOf('/');
    if (slashIdx >= 0) {
      authority = authority.slice(0, slashIdx);
    }
    const { host, user } = parseAuthority(scheme, authority);
    const [hostname, port] = splitHostPort(host);
    return { scheme, host, hostname, port, user, rawQuery, fragment: '' };
  }
  return emptyUrl;
}

/**
 * 镜像 Go url.ParseRequestURI（viaRequest=true）。
 * 用于 ConvertConfig 校验订阅链接与模板链接。
 */
export function goParseRequestURI(rawURL: string): GoUrl {
  if (rawURL === '') {
    throw new GoUrlError(rawURL, 'empty url');
  }
  try {
    return parseBody(rawURL, rawURL, true);
  } catch (e) {
    throw new GoUrlError(rawURL, e instanceof Error ? e.message : String(e));
  }
}

/** 镜像 Go ParseQuery：返回 { values, err }；err 非空时 values 为已解析部分（Go 同款语义）。 */
export function goParseQuery(query: string): { values: Map<string, string[]>; err: string | null } {
  const values = new Map<string, string[]>();
  if (query === '') {
    return { values, err: null };
  }
  let err: string | null = null;
  let rest = query;
  while (rest !== '') {
    let pair: string;
    const ampIdx = rest.indexOf('&');
    if (ampIdx >= 0) {
      pair = rest.slice(0, ampIdx);
      rest = rest.slice(ampIdx + 1);
    } else {
      pair = rest;
      rest = '';
    }
    if (pair.includes(';')) {
      err ??= 'invalid semicolon separator in query';
      continue;
    }
    if (pair === '') {
      continue;
    }
    const eqIdx = pair.indexOf('=');
    const rawKey = eqIdx >= 0 ? pair.slice(0, eqIdx) : pair;
    const rawValue = eqIdx >= 0 ? pair.slice(eqIdx + 1) : '';
    let key: string;
    try {
      key = goUnescape(rawKey, 'query');
    } catch (e) {
      err ??= e instanceof Error ? e.message : String(e);
      continue;
    }
    let value: string;
    try {
      value = goUnescape(rawValue, 'query');
    } catch (e) {
      err ??= e instanceof Error ? e.message : String(e);
      continue;
    }
    const list = values.get(key);
    if (list) {
      list.push(value);
    } else {
      values.set(key, [value]);
    }
  }
  return { values, err };
}

/** 对应 Go u.Query().Get(key)：忽略解析错误，取第一个值。 */
export function goQueryGet(rawQuery: string, key: string): string {
  const { values } = goParseQuery(rawQuery);
  return values.get(key)?.[0] ?? '';
}

/**
 * 对应 Go uri.String() 的实用近似：校验后仅小写化 scheme，其余原样保留。
 * 对现实模板 URL（https 普通链接）与 Go 完全一致；
 * 差异场景（默认端口归一化、path/query 转义重写、fragment 重编码）见容差清单。
 */
export function goUrlString(rawURL: string): string {
  goParseRequestURI(rawURL); // 校验（失败抛错，与 Go 一致）
  const colonIdx = rawURL.indexOf(':');
  if (colonIdx > 0) {
    return rawURL.slice(0, colonIdx).toLowerCase() + rawURL.slice(colonIdx);
  }
  return rawURL;
}
