// 对应 Go parser/vless.go。

import { goQueryGet, goUnescape, goUrlParse, type GoUrl } from './go-url';
import { hasPrefix, parsePort, type ParseConfig } from './common';
import {
  parseError,
  ERR_INVALID_PREFIX,
  ERR_INVALID_STRUCT,
  ERR_INVALID_PORT,
  ERR_CANNOT_PARSE_PARAMS,
} from './errors';
import type { ProxyParser } from './registry';
import type { Proxy } from '../model/proxy/types';

const PREFIXES = ['vless://'];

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
  let port: number;
  try {
    port = parsePort(portStr);
  } catch (e) {
    throw parseError(ERR_INVALID_PORT, e instanceof Error ? e.message : String(e));
  }

  const get = (key: string): string => goQueryGet(link.rawQuery, key);
  const uuid = link.user?.username ?? '';
  const flow = get('flow');
  const security = get('security');
  const alpnStr = get('alpn');
  const sni = get('sni');
  const insecure = get('allowInsecure');
  const fp = get('fp');
  const pbk = get('pbk');
  const sid = get('sid');
  const path = get('path');
  const host = get('host');
  const serviceName = get('serviceName');
  const type_ = get('type');
  const udp = get('udp');

  const insecureBool = insecure === '1';
  let alpn: string[] | undefined;
  if (alpnStr.includes(',')) {
    alpn = alpnStr.split(',');
  }

  let remarks = link.fragment;
  if (remarks === '') {
    remarks = `${server}:${portStr}`;
  }
  remarks = remarks.trim();

  const result: Proxy['vless'] = {
    server,
    port,
    uuid,
    flow,
    udp: udp === 'true' || config.useUDP,
    skipCertVerify: insecureBool,
  };

  if (alpn && alpn.length > 0) {
    result.alpn = alpn;
  }
  if (fp !== '') {
    result.clientFingerprint = fp;
  }
  if (sni !== '') {
    result.serverName = sni;
  }
  if (security === 'tls') {
    result.tls = true;
  }
  if (security === 'reality') {
    result.tls = true;
    result.realityOpts = {
      publicKey: pbk,
      shortId: sid,
    };
  }

  if (type_ === 'ws') {
    result.network = 'ws';
    result.wsOpts = { path };
    if (host !== '') {
      result.wsOpts.headers = { Host: host };
    }
  }

  if (type_ === 'grpc') {
    result.network = 'grpc';
    result.grpcOpts = { grpcServiceName: serviceName };
  }

  if (type_ === 'http') {
    const headers: Record<string, string[]> = {};
    result.httpOpts = { headers };
    result.httpOpts.path = path.split(',');

    let hosts: string;
    try {
      hosts = goUnescape(host, 'query');
    } catch (e) {
      throw parseError(ERR_CANNOT_PARSE_PARAMS, e instanceof Error ? e.message : String(e));
    }
    result.network = 'http';
    if (hosts !== '') {
      headers['host'] = host.split(',');
    }
  }

  return {
    type: 'vless',
    name: remarks,
    vless: result,
  };
}

export const vlessParser: ProxyParser = {
  parse,
  getPrefixes: () => PREFIXES,
  getType: () => 'vless',
  supportClash: () => false,
  supportMeta: () => true,
};
