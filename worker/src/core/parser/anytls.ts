// 对应 Go parser/anytls.go。

import { goQueryGet, goUrlParse, type GoUrl } from './go-url';
import { hasPrefix, parsePort, type ParseConfig } from './common';
import { parseError, ERR_INVALID_PREFIX, ERR_INVALID_STRUCT, ERR_INVALID_PORT } from './errors';
import type { ProxyParser } from './registry';
import type { Proxy } from '../model/proxy/types';

const PREFIXES = ['anytls://'];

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

  const username = link.user?.username ?? '';
  // Go：无 ':' 时 password 回退为 username
  const password = link.user?.hasPassword ? link.user.password : username;

  const get = (key: string): string => goQueryGet(link.rawQuery, key);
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

  const insecure = get('insecure');
  const sni = get('sni');
  const insecureBool = insecure === '1';
  let alpn: string[] | undefined;
  const alpnValue = get('alpn');
  if (alpnValue !== '') {
    alpn = alpnValue.split(',');
  }
  const clientFingerprint = get('fp');

  let remarks = link.fragment;
  if (remarks === '') {
    remarks = `${server}:${portStr}`;
  }
  remarks = remarks.trim();

  return {
    type: 'anytls',
    name: remarks,
    anytls: {
      server,
      port,
      password,
      alpn,
      sni,
      clientFingerprint,
      skipCertVerify: insecureBool,
      udp: config.useUDP,
    },
  };
}

export const anytlsParser: ProxyParser = {
  parse,
  getPrefixes: () => PREFIXES,
  getType: () => 'anytls',
  supportClash: () => false,
  supportMeta: () => true,
};
