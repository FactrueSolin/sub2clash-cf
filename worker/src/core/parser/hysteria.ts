// 对应 Go parser/hysteria.go。

import { goQueryGet, goUrlParse, type GoUrl } from './go-url';
import { hasPrefix, parsePort, type ParseConfig } from './common';
import { parseError, ERR_INVALID_PREFIX, ERR_INVALID_STRUCT, ERR_INVALID_PORT } from './errors';
import type { ProxyParser } from './registry';
import type { Proxy } from '../model/proxy/types';

const PREFIXES = ['hysteria://'];

/** 对应 Go strconv.ParseBool：1/t/T/TRUE/true/True/0/f/F/FALSE/false/False，其余报错。 */
function parseGoBool(s: string): boolean | undefined {
  switch (s) {
    case '1':
    case 't':
    case 'T':
    case 'true':
    case 'TRUE':
    case 'True':
      return true;
    case '0':
    case 'f':
    case 'F':
    case 'false':
    case 'FALSE':
    case 'False':
      return false;
    default:
      return undefined;
  }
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

  const get = (key: string): string => goQueryGet(link.rawQuery, key);
  const protocol = get('protocol');
  const auth = get('auth');
  const authStr = get('auth-str');
  const insecure = get('insecure');
  const upmbps = get('upmbps');
  const downmbps = get('downmbps');
  const obfs = get('obfs');
  let alpnStr = get('alpn');

  // Go：strconv.ParseBool 失败 → false
  const parsed = parseGoBool(insecure);
  const insecureBool = parsed ?? false;

  let alpn: string[] | undefined;
  alpnStr = alpnStr.trim();
  if (alpnStr !== '') {
    alpn = alpnStr.split(',');
  }

  let remarks = link.fragment;
  if (remarks === '') {
    remarks = `${server}:${portStr}`;
  }
  remarks = remarks.trim();

  return {
    type: 'hysteria',
    name: remarks,
    hysteria: {
      server,
      port,
      up: upmbps,
      down: downmbps,
      auth,
      authString: authStr,
      obfs,
      skipCertVerify: insecureBool,
      alpn,
      protocol,
    },
  };
}

export const hysteriaParser: ProxyParser = {
  parse,
  getPrefixes: () => PREFIXES,
  getType: () => 'hysteria',
  supportClash: () => false,
  supportMeta: () => true,
};
