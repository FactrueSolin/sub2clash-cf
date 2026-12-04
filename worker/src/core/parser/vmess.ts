// 对应 Go parser/vmess.go（base64 → JSON 载荷）。

import { decodeBase64 } from '../utils/base64';
import { goUnescape } from './go-url';
import { hasPrefix, parsePort, type ParseConfig } from './common';
import {
  parseError,
  ERR_INVALID_PREFIX,
  ERR_INVALID_STRUCT,
  ERR_INVALID_BASE64,
  ERR_INVALID_PORT,
} from './errors';
import type { ProxyParser } from './registry';
import type { Proxy } from '../model/proxy/types';

const PREFIXES = ['vmess://'];

interface VmessJson {
  v?: unknown;
  ps?: string;
  add?: string;
  port?: unknown;
  id?: string;
  aid?: unknown;
  scy?: string;
  net?: string;
  type?: string;
  host?: string;
  path?: string;
  tls?: string;
  sni?: string;
  alpn?: string;
  fp?: string;
}

function parse(config: ParseConfig, proxy: string): Proxy {
  if (!hasPrefix(proxy, PREFIXES)) {
    throw parseError(ERR_INVALID_PREFIX, proxy);
  }

  let target = proxy;
  for (const prefix of PREFIXES) {
    if (target.startsWith(prefix)) {
      target = target.slice(prefix.length);
      break;
    }
  }
  let base64Payload: string;
  try {
    base64Payload = decodeBase64(target, true);
  } catch (e) {
    throw parseError(ERR_INVALID_BASE64, e instanceof Error ? e.message : String(e));
  }

  let vmess: VmessJson;
  try {
    const parsed: unknown = JSON.parse(base64Payload);
    // Go：json.Unmarshal 要求顶层为对象；数字/字符串/null 等会报错
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new Error('json: cannot unmarshal into VmessJson');
    }
    vmess = parsed as VmessJson;
  } catch (e) {
    // Go json.Unmarshal 错误文案与 JS 不同（容差清单），行为一致：报错→回退
    throw parseError(ERR_INVALID_STRUCT, e instanceof Error ? e.message : String(e));
  }

  // Go：switch vmess.Port.(type)——string → ParsePort；float64 → 截断；其他类型保持 0
  let port = 0;
  if (typeof vmess.port === 'string') {
    try {
      port = parsePort(vmess.port);
    } catch (e) {
      throw parseError(ERR_INVALID_PORT, e instanceof Error ? e.message : String(e));
    }
  } else if (typeof vmess.port === 'number') {
    port = Math.trunc(vmess.port);
  }

  // Go：switch vmess.Aid.(type)——string → Atoi；float64 → 截断；其他保持 0
  let aid = 0;
  if (typeof vmess.aid === 'string') {
    if (!/^[+-]?[0-9]+$/.test(vmess.aid)) {
      throw parseError(ERR_INVALID_STRUCT, `strconv.Atoi: parsing ${JSON.stringify(vmess.aid)}: invalid syntax`);
    }
    const n = Number(vmess.aid);
    if (!Number.isSafeInteger(n)) {
      throw parseError(ERR_INVALID_STRUCT, `strconv.Atoi: parsing ${JSON.stringify(vmess.aid)}: value out of range`);
    }
    aid = n;
  } else if (typeof vmess.aid === 'number') {
    aid = Math.trunc(vmess.aid);
  }

  let scy = vmess.scy ?? '';
  if (scy === '') {
    scy = 'auto';
  }

  // Go：url.QueryUnescape(ps) 失败时保留原值（'+' → 空格）
  let name = vmess.ps ?? '';
  try {
    name = goUnescape(vmess.ps ?? '', 'query');
  } catch {
    name = vmess.ps ?? '';
  }

  const alpnStr = vmess.alpn ?? '';
  let alpn: string[] | undefined;
  if (alpnStr.includes(',')) {
    alpn = alpnStr.split(',');
  }

  const result: Proxy['vmess'] = {
    server: vmess.add ?? '',
    port,
    uuid: vmess.id ?? '',
    alterId: aid,
    cipher: scy,
    udp: config.useUDP,
  };

  if (alpn && alpn.length > 0) {
    result.alpn = alpn;
  }
  if ((vmess.fp ?? '') !== '') {
    result.clientFingerprint = vmess.fp;
  }
  if ((vmess.sni ?? '') !== '') {
    result.serverName = vmess.sni;
  }
  if (vmess.tls === 'tls') {
    result.tls = true;
  }

  const net = vmess.net ?? '';
  if (net === 'ws') {
    let path = vmess.path ?? '';
    if (path === '') {
      path = '/';
    }
    let host = vmess.host ?? '';
    if (host === '') {
      host = vmess.add ?? '';
    }
    result.network = 'ws';
    result.wsOpts = {
      path,
      headers: { Host: host },
    };
  }
  if (net === 'grpc') {
    result.grpcOpts = { grpcServiceName: vmess.path ?? '' };
    result.network = 'grpc';
  }
  if (net === 'h2') {
    result.http2Opts = {
      host: (vmess.host ?? '').split(','),
      path: vmess.path ?? '',
    };
    result.network = 'h2';
  }

  return {
    type: 'vmess',
    name,
    vmess: result,
  };
}

export const vmessParser: ProxyParser = {
  parse,
  getPrefixes: () => PREFIXES,
  getType: () => 'vmess',
  supportClash: () => true,
  supportMeta: () => true,
};
