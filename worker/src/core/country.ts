// 对应 Go common/proxy.go：国家匹配（GetContryName）与国家组构建（AddProxy）。
//
// 与 Go 的行为差异（确定性改进，见迁移文档 §4.3.3）：
// - Go 的 map 迭代是随机序，多键命中时结果不确定；TS 用源文件键序（插入序），
//   同一输入永远得到同一国家名。
// - Go 的 len(v)==2 是字节长度；TS 用 UTF-8 字节长度等价实现。

import {
  COUNTRY_ENGLISH_NAME,
  COUNTRY_CHINESE_NAME,
  COUNTRY_FLAG,
  COUNTRY_ISO,
} from './model/country-data';
import { getSupportProxyTypes } from './model/clash';
import type { GeneratedConfig, GeneratedGroup } from './generated-config';
import type { Proxy } from './model/proxy/types';

const utf8Encoder = new TextEncoder();

function utf8Length(s: string): number {
  return utf8Encoder.encode(s).length;
}

/** 对应 Go GetContryName（保留 Go 原拼写）。 */
export function getContryName(countryKey: string): string {
  const countryMaps: ReadonlyArray<Readonly<Record<string, string>>> = [
    COUNTRY_FLAG,
    COUNTRY_CHINESE_NAME,
    COUNTRY_ISO,
    COUNTRY_ENGLISH_NAME,
  ];

  for (let i = 0; i < countryMaps.length; i++) {
    const countryMap = countryMaps[i];
    if (i === 2) {
      // ISO 特殊分支：按 - _ 空格 切分，取 2 字节片段（国家码），大写后查表
      const splitChars = ['-', '_', ' '];
      const keys: string[] = [];
      for (const splitChar of splitChars) {
        for (const v of countryKey.split(splitChar)) {
          if (utf8Length(v) === 2) {
            keys.push(v);
          }
        }
      }
      for (const v of keys) {
        const country = countryMap[v.toUpperCase()];
        if (country !== undefined) {
          return country;
        }
      }
    }
    for (const [k, v] of Object.entries(countryMap)) {
      if (countryKey.includes(k)) {
        return v;
      }
    }
  }
  return '其他地区';
}

/**
 * 对应 Go AddProxy：把节点加入结果集，并按国家归组（已存在同名组则追加）。
 * autotest=false → select 组；autotest=true → url-test 组（gstatic 204 探测）。
 */
export function addProxy(
  sub: GeneratedConfig,
  autotest: boolean,
  lazy: boolean,
  clashType: number,
  proxies: Proxy[],
): void {
  const proxyTypes = getSupportProxyTypes(clashType);

  for (const proxy of proxies) {
    if (!proxyTypes.has(proxy.type)) {
      continue;
    }
    sub.proxy.push(proxy);
    let haveProxyGroup = false;
    const countryName = getContryName(proxy.name);
    for (const group of sub.proxyGroup) {
      if (group.name === countryName) {
        group.proxies = [...(group.proxies ?? []), proxy.name];
        group.size = (group.size ?? 0) + 1;
        haveProxyGroup = true;
      }
    }
    if (!haveProxyGroup) {
      const newGroup: GeneratedGroup = !autotest
        ? {
            name: countryName,
            type: 'select',
            proxies: [proxy.name],
            isCountry: true,
            size: 1,
          }
        : {
            name: countryName,
            type: 'url-test',
            proxies: [proxy.name],
            isCountry: true,
            url: 'http://www.gstatic.com/generate_204',
            interval: 300,
            tolerance: 50,
            lazy,
            size: 1,
          };
      sub.proxyGroup.push(newGroup);
    }
  }
}
