// 对应 Go parser/common.go。

import { decodeBase64, decodeBase64Bytes } from '../utils/base64';
import { parseError, ERR_INVALID_STRUCT, type ParseError } from './errors';
import type { Proxy } from '../model/proxy/types';
import { parseProxyWithRegistry } from './registry';
import { isValidUtf8 } from '../utils/utf8';

export interface ParseConfig {
  useUDP: boolean;
}

export function hasPrefix(proxy: string, prefixes: string[]): boolean {
  for (const prefix of prefixes) {
    if (proxy.startsWith(prefix)) {
      return true;
    }
  }
  return false;
}

/** 对应 Go parser.ParsePort：Atoi + 1..65535 范围（错误文案含 Go 原有拼写 "invaild"）。 */
export function parsePort(portStr: string): number {
  if (!/^[+-]?[0-9]+$/.test(portStr)) {
    throw new Error(`strconv.Atoi: parsing ${JSON.stringify(portStr)}: invalid syntax`);
  }
  const port = Number(portStr);
  if (!Number.isSafeInteger(port)) {
    throw new Error(`strconv.Atoi: parsing ${JSON.stringify(portStr)}: value out of range`);
  }
  if (port < 1 || port > 65535) {
    throw new Error('invaild port range');
  }
  return port;
}

const BASE64_CHARSET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/**
 * 对应 Go parser.isLikelyBase64：不严格判断是否合法 Base64。
 * 忠实移植 Go 版的 TrimSuffix quirk：只去掉一个尾部 '=' 再做字符集检查，
 * 且去尾后的串若仍含 '=' 则跳过字符集检查直接尝试解码。
 */
export function isLikelyBase64(s: string): boolean {
  if (s.trim() === '') {
    return false;
  }
  const oneTrimmed = s.endsWith('=') ? s.slice(0, -1) : s;
  let target = s;
  if (!oneTrimmed.includes('=')) {
    target = oneTrimmed;
    for (const c of target) {
      if (!BASE64_CHARSET.includes(c)) {
        return false;
      }
    }
  }
  let decodedBytes: Uint8Array;
  try {
    decodedBytes = decodeBase64Bytes(target, true);
  } catch {
    return false;
  }
  // Go utf8.ValidString(decoded)：非法 UTF-8 → false
  if (!isValidUtf8(decodedBytes)) {
    return false;
  }
  return true;
}

/** 对应 Go parser.ParseProxies：跳过严格空串，逐个解析，任一失败即抛错。 */
export function parseProxies(config: ParseConfig, ...proxies: string[]): Proxy[] {
  const result: Proxy[] = [];
  for (const proxy of proxies) {
    if (proxy !== '') {
      result.push(parseProxyWithRegistry(config, proxy));
    }
  }
  return result;
}

export type { ParseError };
