// 对应 Go parser/registry.go。Go 版用 map + 锁（并发安全）；Workers 单线程且
// 注册只发生在模块加载期，TS 版用普通 Map。前缀互不重叠，迭代顺序不影响匹配结果。

import type { Proxy } from '../model/proxy/types';
import { parseError, ERR_INVALID_PREFIX, ERR_INVALID_STRUCT } from './errors';
import type { ParseConfig } from './common';

export interface ProxyParser {
  parse(config: ParseConfig, proxy: string): Proxy;
  getPrefixes(): string[];
  getType(): string;
  supportClash(): boolean;
  supportMeta(): boolean;
}

const registry = new Map<string, ProxyParser>();

export function registerParser(parser: ProxyParser): void {
  for (const prefix of parser.getPrefixes()) {
    registry.set(prefix, parser);
  }
}

export function getParser(prefix: string): ProxyParser | undefined {
  return registry.get(prefix);
}

export function getAllParsers(): Map<string, ProxyParser> {
  return new Map(registry);
}

export function getAllPrefixes(): string[] {
  return [...registry.keys()];
}

/** 对应 Go ParseProxyWithRegistry：TrimSpace 后按前缀分发；未命中报 unsupported protocol。 */
export function parseProxyWithRegistry(config: ParseConfig, proxy: string): Proxy {
  const trimmed = proxy.trim();
  if (trimmed === '') {
    throw parseError(ERR_INVALID_STRUCT, 'empty proxy string');
  }
  for (const [prefix, parser] of registry) {
    if (trimmed.startsWith(prefix)) {
      return parser.parse(config, trimmed);
    }
  }
  throw parseError(ERR_INVALID_PREFIX, 'unsupported protocol');
}
