// 对应 Go model/convert_config.go。JSON 字段名是前后端契约（前端 Lit 应用与
// 短链接口都依赖），逐字保留（含 Go 侧的拼写 ignoreCountryGroup）。

import { decodeBase64 } from '../utils/base64';
import { goParseRequestURI, goUrlString } from '../parser/go-url';

export interface RuleProvider {
  behavior: string;
  url: string;
  group: string;
  prepend: boolean;
  name: string;
}

export interface RuleEntry {
  rule: string;
  prepend: boolean;
}

export interface ConvertConfig {
  clashType: number;
  subscriptions: string[] | null;
  proxies: string[] | null;
  refresh: boolean;
  template: string;
  ruleProviders: RuleProvider[] | null;
  rules: RuleEntry[] | null;
  autoTest: boolean;
  lazy: boolean;
  sort: string;
  remove: string;
  replace: Record<string, string> | null;
  nodeList: boolean;
  ignoreCountryGroup: boolean;
  userAgent: string;
  useUDP: boolean;
}

export const CLASH = 1;
export const CLASH_META = 2;

function msg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** 对应 Go json.Unmarshal 的字段级类型检查；类型不匹配抛错（行为与 Go 一致，文案为近似）。 */
function unmarshalConvertConfig(parsed: unknown): ConvertConfig {
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('json: cannot unmarshal into ConvertConfig');
  }
  const obj = parsed as Record<string, unknown>;
  const out: ConvertConfig = {
    clashType: 0,
    subscriptions: null,
    proxies: null,
    refresh: false,
    template: '',
    ruleProviders: null,
    rules: null,
    autoTest: false,
    lazy: false,
    sort: '',
    remove: '',
    replace: null,
    nodeList: false,
    ignoreCountryGroup: false,
    userAgent: '',
    useUDP: false,
  };

  const requireString = (key: string): string => {
    const v = obj[key];
    if (v === undefined || v === null) return '';
    if (typeof v !== 'string') {
      throw new Error(`json: cannot unmarshal ${typeof v} into string field ${key}`);
    }
    return v;
  };
  const requireBool = (key: string): boolean => {
    const v = obj[key];
    if (v === undefined || v === null) return false;
    if (typeof v !== 'boolean') {
      throw new Error(`json: cannot unmarshal ${typeof v} into bool field ${key}`);
    }
    return v;
  };
  const requireStringArray = (key: string): string[] | null => {
    const v = obj[key];
    if (v === undefined || v === null) return null;
    if (!Array.isArray(v)) {
      throw new Error(`json: cannot unmarshal ${typeof v} into []string field ${key}`);
    }
    return v.map((item, i) => {
      if (typeof item !== 'string') {
        throw new Error(`json: cannot unmarshal element ${i} into string field ${key}`);
      }
      return item;
    });
  };

  // clashType：Go int 类型，JSON 必须是整数
  if (obj.clashType !== undefined && obj.clashType !== null) {
    if (typeof obj.clashType !== 'number' || !Number.isInteger(obj.clashType)) {
      throw new Error('json: cannot unmarshal into model.ClashType');
    }
    out.clashType = obj.clashType;
  }

  out.subscriptions = requireStringArray('subscriptions');
  out.proxies = requireStringArray('proxies');
  out.refresh = requireBool('refresh');
  out.template = requireString('template');
  out.autoTest = requireBool('autoTest');
  out.lazy = requireBool('lazy');
  out.sort = requireString('sort');
  out.remove = requireString('remove');
  out.nodeList = requireBool('nodeList');
  out.ignoreCountryGroup = requireBool('ignoreCountryGroup');
  out.userAgent = requireString('userAgent');
  out.useUDP = requireBool('useUDP');

  if (obj.replace !== undefined && obj.replace !== null) {
    if (typeof obj.replace !== 'object' || Array.isArray(obj.replace)) {
      throw new Error('json: cannot unmarshal into map[string]string field replace');
    }
    const replace: Record<string, string> = {};
    for (const [k, v] of Object.entries(obj.replace as Record<string, unknown>)) {
      if (typeof v !== 'string') {
        throw new Error(`json: cannot unmarshal replace value into string field ${k}`);
      }
      replace[k] = v;
    }
    out.replace = replace;
  }

  if (obj.rules !== undefined && obj.rules !== null) {
    if (!Array.isArray(obj.rules)) {
      throw new Error('json: cannot unmarshal into []RuleStruct field rules');
    }
    out.rules = obj.rules.map((item, i) => {
      if (typeof item !== 'object' || item === null || Array.isArray(item)) {
        throw new Error(`json: cannot unmarshal rules element ${i} into RuleStruct`);
      }
      const r = item as Record<string, unknown>;
      return {
        rule: r.rule === undefined || r.rule === null ? '' : expectString(r.rule, `rules[${i}].rule`),
        prepend: r.prepend === undefined || r.prepend === null ? false : expectBool(r.prepend, `rules[${i}].prepend`),
      };
    });
  }

  if (obj.ruleProviders !== undefined && obj.ruleProviders !== null) {
    if (!Array.isArray(obj.ruleProviders)) {
      throw new Error('json: cannot unmarshal into []RuleProviderStruct field ruleProviders');
    }
    out.ruleProviders = obj.ruleProviders.map((item, i) => {
      if (typeof item !== 'object' || item === null || Array.isArray(item)) {
        throw new Error(`json: cannot unmarshal ruleProviders element ${i} into RuleProviderStruct`);
      }
      const rp = item as Record<string, unknown>;
      return {
        behavior: rp.behavior === undefined || rp.behavior === null ? '' : expectString(rp.behavior, `ruleProviders[${i}].behavior`),
        url: rp.url === undefined || rp.url === null ? '' : expectString(rp.url, `ruleProviders[${i}].url`),
        group: rp.group === undefined || rp.group === null ? '' : expectString(rp.group, `ruleProviders[${i}].group`),
        prepend: rp.prepend === undefined || rp.prepend === null ? false : expectBool(rp.prepend, `ruleProviders[${i}].prepend`),
        name: rp.name === undefined || rp.name === null ? '' : expectString(rp.name, `ruleProviders[${i}].name`),
      };
    });
  }

  return out;
}

function expectString(v: unknown, field: string): string {
  if (typeof v !== 'string') {
    throw new Error(`json: cannot unmarshal ${typeof v} into string field ${field}`);
  }
  return v;
}

function expectBool(v: unknown, field: string): boolean {
  if (typeof v !== 'boolean') {
    throw new Error(`json: cannot unmarshal ${typeof v} into bool field ${field}`);
  }
  return v;
}

/**
 * 对应 Go ParseConvertQuery：base64url → JSON → 业务校验。
 * 错误文案是 API 契约（前端直接展示），自有文案逐字移植；
 * 底层库错误文案（Go json/url 运行时错误）为近似值，见容差清单。
 */
export function parseConvertQuery(config: string): ConvertConfig {
  let queryBytes: string;
  try {
    queryBytes = decodeBase64(config, true);
  } catch (e) {
    throw new Error('参数错误: ' + msg(e));
  }

  let query: ConvertConfig;
  try {
    query = unmarshalConvertConfig(JSON.parse(queryBytes));
  } catch (e) {
    throw new Error('参数错误: ' + msg(e));
  }

  if ((query.subscriptions === null || query.subscriptions.length === 0) &&
      (query.proxies === null || query.proxies.length === 0)) {
    throw new Error('参数错误: sub 和 proxy 不能同时为空');
  }

  if (query.subscriptions !== null && query.subscriptions.length > 0) {
    for (const sub of query.subscriptions) {
      if (!sub.startsWith('http')) {
        throw new Error('参数错误: sub 格式错误');
      }
      try {
        goParseRequestURI(sub);
      } catch (e) {
        throw new Error('参数错误: ' + msg(e));
      }
    }
  } else {
    query.subscriptions = null;
  }

  if (query.template !== '' && query.template.startsWith('http')) {
    // Go：ParseRequestURI 错误直接返回（无“参数错误”前缀）
    query.template = goUrlString(query.template);
  }

  if (query.ruleProviders !== null && query.ruleProviders.length > 0) {
    const names = new Set<string>();
    for (const ruleProvider of query.ruleProviders) {
      if (names.has(ruleProvider.name)) {
        throw new Error('参数错误: Rule-Provider 名称重复');
      }
      names.add(ruleProvider.name);
    }
  } else {
    query.ruleProviders = null;
  }

  return query;
}

/**
 * 序列化为 JSON 对象（对应 Go json.Marshal(ConvertConfig)）：
 * 所有键恒在（Go 无 omitempty），nil 切片/map → null。键序与结构体一致。
 */
export function serializeConvertConfig(c: ConvertConfig): Record<string, unknown> {
  return {
    clashType: c.clashType,
    subscriptions: c.subscriptions ?? null,
    proxies: c.proxies ?? null,
    refresh: c.refresh,
    template: c.template,
    ruleProviders: c.ruleProviders ?? null,
    rules: c.rules ?? null,
    autoTest: c.autoTest,
    lazy: c.lazy,
    sort: c.sort,
    remove: c.remove,
    replace: c.replace ?? null,
    nodeList: c.nodeList,
    ignoreCountryGroup: c.ignoreCountryGroup,
    userAgent: c.userAgent,
    useUDP: c.useUDP,
  };
}

/** 从存储的 JSON 反序列化（短链读回；损坏数据抛错，由 handler 映射为 401）。 */
export function deserializeConvertConfig(parsed: unknown): ConvertConfig {
  return unmarshalConvertConfig(parsed);
}
