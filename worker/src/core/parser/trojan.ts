// 对应 Go parser/trojan.go。

import { goQueryGet, goUrlParse, type GoUrl } from './go-url';
import { hasPrefix, parsePort, type ParseConfig } from './common';
import { parseError, ERR_INVALID_PREFIX, ERR_INVALID_STRUCT, ERR_INVALID_PORT } from './errors';
import type { ProxyParser } from './registry';
import type { Proxy } from '../model/proxy/types';

const PREFIXES = ['trojan://'];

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

  // Go：trojan 用 userinfo 的 username 作为密码
  const password = link.user?.username ?? '';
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

  const get = (key: string): string => goQueryGet(link.rawQuery, key);
  const network = get('type');
  const security = get('security');
  const alpnStr = get('alpn');
  const sni = get('sni');
  const pbk = get('pbk');
  const sid = get('sid');
  const fp = get('fp');
  const path = get('path');
  const host = get('host');
  const serviceName = get('serviceName');
  const udp = get('udp');
  const insecure = get('allowInsecure');

  const insecureBool = insecure === '1';
  const result: Proxy['trojan'] = {
    server,
    port,
    password,
    network,
    udp: udp === 'true' || config.useUDP,
    skipCertVerify: insecureBool,
  };

  let alpn: string[] | undefined;
  if (alpnStr.includes(',')) {
    alpn = alpnStr.split(',');
  }
  if (alpn && alpn.length > 0) {
    result.alpn = alpn;
  }
  if (fp !== '') {
    result.clientFingerprint = fp;
  }
  if (sni !== '') {
    result.sni = sni;
  }
  if (security === 'reality') {
    result.realityOpts = {
      publicKey: pbk,
      shortId: sid,
    };
  }
  if (network === 'ws') {
    result.network = 'ws';
    result.wsOpts = {
      path,
      headers: { Host: host },
    };
  }
  if (network === 'grpc') {
    result.grpcOpts = { grpcServiceName: serviceName };
  }

  return {
    type: 'trojan',
    name: remarks,
    trojan: result,
  };
}

export const trojanParser: ProxyParser = {
  parse,
  getPrefixes: () => PREFIXES,
  getType: () => 'trojan',
  supportClash: () => true,
  supportMeta: () => true,
};
