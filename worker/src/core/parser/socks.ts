// 对应 Go parser/socks.go。

import { decodeBase64 } from '../utils/base64';
import { goQueryGet, goUrlParse, type GoUrl } from './go-url';
import { hasPrefix, isLikelyBase64, parsePort, type ParseConfig } from './common';
import { parseError, ERR_INVALID_PREFIX, ERR_INVALID_STRUCT, ERR_INVALID_PORT } from './errors';
import type { ProxyParser } from './registry';
import type { Proxy } from '../model/proxy/types';

const PREFIXES = ['socks://', 'socks5://'];

function parse(config: ParseConfig, proxy: string): Proxy {
  if (!hasPrefix(proxy, PREFIXES)) {
    throw parseError(ERR_INVALID_PREFIX, proxy);
  }

  let link: GoUrl;
  try {
    link = goUrlParse(proxy);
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
    throw parseError(ERR_INVALID_PORT, e instanceof Error ? e.message : String(e));
  }

  let remarks = link.fragment;
  if (remarks === '') {
    remarks = `${server}:${portStr}`;
  }
  remarks = remarks.trim();

  let username = link.user?.username ?? '';
  let password = link.user?.password ?? '';
  const hasPassword = link.user?.hasPassword ?? false;

  if (!hasPassword && isLikelyBase64(username)) {
    try {
      const decodedStr = decodeBase64(username, true);
      const usernameAndPassword = decodedStr.split(':');
      if (usernameAndPassword.length === 2) {
        username = usernameAndPassword[0];
        password = usernameAndPassword[1];
      } else {
        username = decodedStr;
      }
    } catch {
      // Go：err == nil 才使用解码结果
    }
  }

  const tls = goQueryGet(link.rawQuery, 'tls');
  const udp = goQueryGet(link.rawQuery, 'udp');

  return {
    type: 'socks5',
    name: remarks,
    socks: {
      server,
      port,
      userName: username,
      password,
      tls: tls === 'true',
      udp: udp === 'true' || config.useUDP,
    },
  };
}

export const socksParser: ProxyParser = {
  parse,
  getPrefixes: () => PREFIXES,
  getType: () => 'socks5',
  supportClash: () => true,
  supportMeta: () => true,
};
