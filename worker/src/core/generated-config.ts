// 对应 Go common/generated_config.go 的运行期叠加模型（类型部分）。
// 序列化逻辑在 yaml-patch.ts（generatedGroupToYamlMap/generatedRulePatchToYamlMap）。

import type { Proxy } from './model/proxy/types';

/**
 * generatedConfig：运行期最小叠加层。
 * - proxy：解析出的节点（过滤/去重/分组等中间处理）
 * - proxyGroup：模板中参与占位符展开的组 + 生成的国家组
 * - rule：模板规则 + 用户追加规则
 */
export interface GeneratedConfig {
  proxy: Proxy[];
  proxyGroup: GeneratedGroup[];
  rule: string[];
}

/**
 * generatedGroup：本项目生成/参与的代理组最小模型。
 * size/isCountry 对应 Go yaml:"-"（仅运行期，不参与 YAML 输出）。
 */
export interface GeneratedGroup {
  type?: string;
  name?: string;
  proxies?: string[];
  url?: string;
  interval?: number;
  tolerance?: number;
  lazy?: boolean;
  size?: number;
  isCountry?: boolean;
}

/** generatedRulePatch：追加/覆盖的 rule-provider 最小模型（对应 Go 同名结构）。 */
export interface GeneratedRulePatch {
  type?: string;
  behavior?: string;
  url?: string;
  path?: string;
  interval?: number;
  format?: string;
}

// --- 排序（对应 Go sortGeneratedGroups） ---

// Go 用 golang.org/x/text 的 zh collation；TS 用 ICU 的 zh 排序（同为 CLDR 拼音序，
// 显示顺序基本一致；跨实现字节级差异风险见容差清单——仅影响国家组展示顺序）。
const zhCollator = new Intl.Collator('zh');

function byName(a: GeneratedGroup, b: GeneratedGroup): number {
  return zhCollator.compare(a.name ?? '', b.name ?? '');
}

function bySize(a: GeneratedGroup, b: GeneratedGroup): number {
  const sa = a.size ?? 0;
  const sb = b.size ?? 0;
  if (sa === sb) {
    // Go：Name < Name（字节序）；TS 字符串比较对 BMP 字符与 UTF-8 字节序一致
    return (a.name ?? '') < (b.name ?? '') ? -1 : (a.name ?? '') > (b.name ?? '') ? 1 : 0;
  }
  return sa - sb;
}

/**
 * 对应 Go sortGeneratedGroups。Go 的 sort.Sort 不稳定但国家组名称唯一（全序），
 * JS 的稳定排序结果一致。
 */
export function sortGeneratedGroups(groups: GeneratedGroup[], sortMode: string): void {
  switch (sortMode) {
    case 'sizeasc':
      groups.sort(bySize);
      break;
    case 'sizedesc':
      groups.sort((a, b) => -bySize(a, b));
      break;
    case 'nameasc':
      groups.sort(byName);
      break;
    case 'namedesc':
      groups.sort((a, b) => -byName(a, b));
      break;
    default:
      groups.sort(byName);
      break;
  }
}
