// 对应 Go parser/shadowsocks.go。

import { decodeBase64 } from '../utils/base64';
import { goUrlParse, type GoUrl } from './go-url';
import { hasPrefix, isLikelyBase64, parsePort, type ParseConfig } from './common';
import { parseError, ERR_INVALID_PREFIX, ERR_INVALID_STRUCT } from './errors';
import type { ProxyParser } from './registry';
import type { Proxy } from '../model/proxy/types';

const PREFIXES = ['ss://'];

function parse(config: ParseConfig, proxy: string): Proxy {
  if (!hasPrefix(proxy, PREFIXES)) {
    throw parseError(ERR_INVALID_PREFIX, proxy);
  }

  let target = proxy;
  if (!target.includes('@')) {
    // Go：strings.SplitN(proxy, "#", 2)——s[1] 保留第一个 '#' 之后的全部内容（含后续 '#'）
    const hashIdx = target.indexOf('#');
    const head = hashIdx >= 0 ? target.slice(0, hashIdx) : target;
    const tail = hashIdx >= 0 ? target.slice(hashIdx + 1) : undefined;
    let stripped = head;
    for (const prefix of PREFIXES) {
      if (stripped.startsWith(prefix)) {
        stripped = stripped.slice(prefix.length);
        break;
      }
    }
    let d: string;
    try {
      d = decodeBase64(stripped, true);
    } catch (e) {
      throw parseError(ERR_INVALID_STRUCT, e instanceof Error ? e.message : String(e));
    }
    target = tail !== undefined ? 'ss://' + d + '#' + tail : 'ss://' + d;
  }

  let link: GoUrl;
  try {
    link = goUrlParse(target);
  } catch (e) {
    throw parseError(ERR_INVALID_STRUCT, e instanceof Error ? e.message : String(e));
  }

  const server = link.hostname;
  if (server === '') {
    throw parseError(ERR_INVALID_STRUCT, 'missing server host');
  }

  const portStr = link.port;
  if (portStr === '') {
    throw parseError(ERR_INVALID_STRUCT, 'missing server port');
  }
  let port: number;
  try {
    port = parsePort(portStr);
  } catch (e) {
    throw parseError(ERR_INVALID_STRUCT, e instanceof Error ? e.message : String(e));
  }

  let method = link.user?.username ?? '';
  let password = link.user?.password ?? '';
  const hasPassword = link.user?.hasPassword ?? false;

  if (!hasPassword && isLikelyBase64(method)) {
    try {
      const decodedStr = decodeBase64(method, true);
      const methodAndPass = decodedStr.split(':');
      if (methodAndPass.length === 2) {
        method = methodAndPass[0];
        password = methodAndPass[1];
      } else {
        method = decodedStr;
      }
    } catch {
      // Go：err == nil 才使用解码结果；解码失败时保持原值
    }
  }
  if (password !== '' && isLikelyBase64(password)) {
    try {
      password = decodeBase64(password, true);
    } catch (e) {
      throw parseError(ERR_INVALID_STRUCT, e instanceof Error ? e.message : String(e));
    }
  }

  let remarks = link.fragment;
  if (remarks === '') {
    remarks = `${server}:${portStr}`;
  }
  remarks = remarks.trim();

  return {
    type: 'ss',
    name: remarks,
    shadowSocks: {
      cipher: method,
      password,
      server,
      port,
      udp: config.useUDP,
    },
  };
}

export const shadowsocksParser: ProxyParser = {
  parse,
  getPrefixes: () => PREFIXES,
  getType: () => 'ss',
  supportClash: () => true,
  supportMeta: () => true,
};
