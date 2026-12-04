// 对应 Go parser/tuic.go（含 queryGetFirst/parseBoolParam/parseIntParam 辅助函数）。

import { goParseQuery, goQueryGet, goUrlParse, type GoUrl } from './go-url';
import { hasPrefix, parsePort, type ParseConfig } from './common';
import { parseError, ERR_INVALID_PREFIX, ERR_INVALID_STRUCT, ERR_INVALID_PORT } from './errors';
import type { ProxyParser } from './registry';
import type { Proxy } from '../model/proxy/types';

const PREFIXES = ['tuic://'];

/** 按顺序返回第一个非空参数值，兼容下划线（dae 标准）与连字符（clash 风格）命名。 */
function queryGetFirst(rawQuery: string, ...keys: string[]): string {
  for (const key of keys) {
    const v = goQueryGet(rawQuery, key);
    if (v !== '') {
      return v;
    }
  }
  return '';
}

/**
 * 布尔参数：仅当参数存在时生效，1/true/yes/on（不区分大小写）或裸参数名（空值）视为 true。
 * Go 版用 query[key] 检查存在性（含空值）；goQueryGet 无法区分“缺失”与“空值”，
 * 这里用 goParseQuery 的 values 直接检查键存在性。
 */
function parseBoolParam(rawQuery: string, values: Map<string, string[]>, ...keys: string[]): boolean {
  for (const key of keys) {
    const list = values.get(key);
    if (!list) {
      continue;
    }
    const v = (list[0] ?? '').toLowerCase();
    switch (v) {
      case '':
      case '1':
      case 'true':
      case 'yes':
      case 'on':
        return true;
      default:
        return false;
    }
  }
  return false;
}

/** 整数参数：缺失或非法时返回 0（Go strconv.Atoi 错误被忽略）。 */
function parseIntParam(value: string): number {
  if (value === '') {
    return 0;
  }
  if (!/^[+-]?[0-9]+$/.test(value)) {
    return 0;
  }
  return Number(value);
}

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

  const uuid = link.user?.username ?? '';
  const password = link.user?.password ?? '';

  const { values } = goParseQuery(link.rawQuery);

  let alpn: string[] | undefined;
  const alpnStr = queryGetFirst(link.rawQuery, 'alpn');
  if (alpnStr !== '') {
    alpn = alpnStr.split(',');
  }

  let remarks = link.fragment;
  if (remarks === '') {
    remarks = `${server}:${portStr}`;
  }
  remarks = remarks.trim();

  const result: Proxy['tuic'] = {
    server,
    port,
    uuid,
    password,
    token: queryGetFirst(link.rawQuery, 'token'),
    ip: queryGetFirst(link.rawQuery, 'ip'),
    heartbeatInterval: parseIntParam(queryGetFirst(link.rawQuery, 'heartbeat_interval', 'heartbeat-interval')),
    alpn,
    reduceRtt: parseBoolParam(link.rawQuery, values, 'reduce_rtt', 'reduce-rtt'),
    requestTimeout: parseIntParam(queryGetFirst(link.rawQuery, 'request_timeout', 'request-timeout')),
    udpRelayMode: queryGetFirst(link.rawQuery, 'udp_relay_mode', 'udp-relay-mode'),
    congestionController: queryGetFirst(link.rawQuery, 'congestion_control', 'congestion-controller'),
    disableSni: parseBoolParam(link.rawQuery, values, 'disable_sni', 'disable-sni'),
    maxUdpRelayPacketSize: parseIntParam(
      queryGetFirst(link.rawQuery, 'max_udp_relay_packet_size', 'max-udp-relay-packet-size'),
    ),
    fastOpen: parseBoolParam(link.rawQuery, values, 'fast_open', 'fast-open'),
    maxOpenStreams: parseIntParam(queryGetFirst(link.rawQuery, 'max_open_streams', 'max-open-streams')),
    skipCertVerify: parseBoolParam(link.rawQuery, values, 'allow_insecure', 'allow-insecure', 'skip-cert-verify'),
    sni: queryGetFirst(link.rawQuery, 'sni'),
  };

  return {
    type: 'tuic',
    name: remarks,
    tuic: result,
  };
}

export const tuicParser: ProxyParser = {
  parse,
  getPrefixes: () => PREFIXES,
  getType: () => 'tuic',
  supportClash: () => false,
  supportMeta: () => true,
};
