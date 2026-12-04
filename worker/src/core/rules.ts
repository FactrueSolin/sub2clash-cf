// 对应 Go common/rule.go：规则与 rule-provider 规则的前插/尾插。

import type { GeneratedConfig } from './generated-config';

export function prependRuleProvider(
  sub: GeneratedConfig,
  providerName: string,
  group: string,
): void {
  prependRules(sub, `RULE-SET,${providerName},${group}`);
}

export function appenddRuleProvider(
  sub: GeneratedConfig,
  providerName: string,
  group: string,
): void {
  appendRules(sub, `RULE-SET,${providerName},${group}`);
}

/** 对应 Go PrependRules：头部插入。 */
export function prependRules(sub: GeneratedConfig, ...rules: string[]): void {
  sub.rule ??= [];
  sub.rule.unshift(...rules);
}

/**
 * 对应 Go AppendRules：尾部追加，但如果尾部已有 MATCH 规则，
 * 则保持 MATCH 仍是最后一条（strings.Contains 语义，非全等）。
 */
export function appendRules(sub: GeneratedConfig, ...rules: string[]): void {
  sub.rule ??= [];
  if (sub.rule.length === 0) {
    sub.rule.push(...rules);
    return;
  }
  const matchRule = sub.rule[sub.rule.length - 1];
  if (matchRule.includes('MATCH')) {
    sub.rule.splice(sub.rule.length - 1, 1, ...rules, matchRule);
    return;
  }
  sub.rule.push(...rules);
}
