// 对应 Go model/clash.go。注意：必须从 parser/index 导入以触发解析器注册。

import { getAllParsers } from '../parser';

export { CLASH, CLASH_META } from './convert-config';

/** 对应 Go GetSupportProxyTypes：按 clash 类型返回支持的协议 type 集合。 */
export function getSupportProxyTypes(clashType: number): Set<string> {
  const supportProxyTypes = new Set<string>();
  for (const parser of getAllParsers().values()) {
    if (clashType === 1 && parser.supportClash()) {
      supportProxyTypes.add(parser.getType());
    }
    if (clashType === 2 && parser.supportMeta()) {
      supportProxyTypes.add(parser.getType());
    }
  }
  return supportProxyTypes;
}
