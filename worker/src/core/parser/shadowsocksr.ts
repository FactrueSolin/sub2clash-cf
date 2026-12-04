// 对应 Go parser/shadowsocksr.go（含 SplitNRight 辅助函数）。

import { decodeBase64 } from '../utils/base64';
import { goParseQuery } from './go-url';
import { hasPrefix, parsePort, type ParseConfig } from './common';
import {
  parseError,
  ERR_INVALID_PREFIX,
  ERR_INVALID_STRUCT,
  ERR_INVALID_PORT,
  ERR_INVALID_BASE64,
  ERR_CANNOT_PARSE_PARAMS,
} from './errors';
import type { ProxyParser } from './registry';
import type { Proxy } from '../model/proxy/types';

const PREFIXES = ['ssr://'];

/** 对应 Go SplitNRight：从右侧切分，第一段保留全部剩余内容。 */
export function splitNRight(s: string, sep: string, n: number): string[] {
  if (n <= 0) return [];
  if (n === 1) return [s];
  const parts = s.split(sep);
  if (parts.length <= n) return parts;
  const result = new Array<string>(n);
  for (let j = 0; j < n; j++) {
    if (j < n - 1) {
      result[n - j - 1] = parts[parts.length - j - 1];
    } else {
      result[0] = parts.slice(0, parts.length - (n - 1)).join(sep);
      break;
    }
  }
  return result;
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

  let decoded: string;
  try {
    decoded = decodeBase64(target, true);
  } catch (e) {
    throw parseError(ERR_INVALID_BASE64, e instanceof Error ? e.message : String(e));
  }

  // Go：SplitN(decoded, "/?", 2)——第二段保留全部剩余内容（含后续 "/?"）
  const qi = decoded.indexOf('/?');
  if (qi < 0) {
    throw parseError(ERR_INVALID_STRUCT, decoded);
  }
  const serverInfo = decoded.slice(0, qi);
  const paramsPart = decoded.slice(qi + 2);
  const parts = splitNRight(serverInfo, ':', 6);
  if (parts.length < 6) {
    throw parseError(ERR_INVALID_STRUCT, decoded);
  }
  const server = parts[0];
  const protocol = parts[2];
  const method = parts[3];
  const obfs = parts[4];
  let password: string;
  try {
    password = decodeBase64(parts[5], true);
  } catch (e) {
    throw parseError(ERR_INVALID_STRUCT, e instanceof Error ? e.message : String(e));
  }
  let port: number;
  try {
    port = parsePort(parts[1]);
  } catch (e) {
    throw parseError(ERR_INVALID_PORT, e instanceof Error ? e.message : String(e));
  }

  let obfsParam = '';
  let protoParam = '';
  let remarks = '';
  // Go：url.ParseQuery 错误 → ErrCannotParseParams
  const { values, err: queryErr } = goParseQuery(paramsPart);
  if (queryErr !== null) {
    throw parseError(ERR_CANNOT_PARSE_PARAMS, queryErr);
  }
  const get = (key: string): string => values.get(key)?.[0] ?? '';
  // Go quirk：err 在三次 DecodeBase64 中覆盖式累积，最终只抛最后一次错误
  let decodeErr: Error | undefined;
  if (get('obfsparam') !== '') {
    try {
      obfsParam = decodeBase64(get('obfsparam'), true);
      decodeErr = undefined;
    } catch (e) {
      decodeErr = e instanceof Error ? e : new Error(String(e));
    }
  }
  if (get('protoparam') !== '') {
    try {
      protoParam = decodeBase64(get('protoparam'), true);
      decodeErr = undefined;
    } catch (e) {
      decodeErr = e instanceof Error ? e : new Error(String(e));
    }
  }
  if (get('remarks') !== '') {
    try {
      remarks = decodeBase64(get('remarks'), true);
      decodeErr = undefined;
    } catch (e) {
      decodeErr = e instanceof Error ? e : new Error(String(e));
    }
  } else {
    remarks = `${server}:${port}`;
  }
  if (decodeErr !== undefined) {
    throw parseError(ERR_INVALID_STRUCT, decodeErr.message);
  }

  return {
    type: 'ssr',
    name: remarks,
    shadowSocksR: {
      server,
      port,
      protocol,
      cipher: method,
      obfs,
      password,
      obfsParam,
      protocolParam: protoParam,
      udp: config.useUDP,
    },
  };
}

export const shadowsocksRParser: ProxyParser = {
  parse,
  getPrefixes: () => PREFIXES,
  getType: () => 'ssr',
  supportClash: () => true,
  supportMeta: () => true,
};
