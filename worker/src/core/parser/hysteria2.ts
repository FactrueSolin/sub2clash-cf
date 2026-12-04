// 对应 Go parser/hysteria2.go。

import { goQueryGet, goUrlParse, type GoUrl } from './go-url';
import { hasPrefix, parsePort, type ParseConfig } from './common';
import { parseError, ERR_INVALID_PREFIX, ERR_INVALID_STRUCT, ERR_INVALID_PORT } from './errors';
import type { ProxyParser } from './registry';
import type { Proxy } from '../model/proxy/types';

const PREFIXES = ['hysteria2://', 'hy2://'];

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

  const obfs = get('obfs');
  const obfsPassword = get('obfs-password');
  const insecure = get('insecure');
  const sni = get('sni');
  const insecureBool = insecure === '1';

  let remarks = link.fragment;
  if (remarks === '') {
    remarks = `${server}:${portStr}`;
  }
  remarks = remarks.trim();

  // 端口跳跃：URI 社区约定是 mport（Clash Verge Rev），mihomo 字段名 ports 亦兼容
  let ports = get('mport');
  if (ports === '') {
    ports = get('ports');
  }
  let hopInterval = get('hop-interval');
  if (hopInterval === '') {
    hopInterval = get('hop_interval');
  }
  // 宽松解析：非法值静默回退 0（Go strconv.Atoi 错误被忽略）
  const hopIntervalInt = /^[-+]?[0-9]+$/.test(hopInterval) ? Number(hopInterval) : 0;

  return {
    type: 'hysteria2',
    name: remarks,
    hysteria2: {
      server,
      port,
      password,
      obfs,
      obfsPassword,
      sni,
      skipCertVerify: insecureBool,
      ports,
      hopInterval: hopIntervalInt,
    },
  };
}

export const hysteria2Parser: ProxyParser = {
  parse,
  getPrefixes: () => PREFIXES,
  getType: () => 'hysteria2',
  supportClash: () => false,
  supportMeta: () => true,
};
