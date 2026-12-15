// 对应 Go common/sub.go：订阅转换的核心链路。
//
// 三层设计（与 Go 版一致）：
// 1. templateDoc：模板 YAML 完整节点树，也是最终输出真源
// 2. generatedConfig：运行期最小叠加层（模板参与计算的字段 + 生成内容）
// 3. Proxy：节点解析后的 typed 模型，用于过滤、去重、重命名和输出
//
// 与 Go 版的结构差异：订阅拉取/用户信息 HEAD/日志通过 CoreDeps 注入
//（Go 版是包级函数 + 文件缓存；Workers 上对应 Cache API + fetch，见 infra/）。
//
// Worker/DO 拆分（docs/worker-do-render-plan.md §4 方案一）：
// - loadInputs：I/O 层（模板文本 + 订阅文本），跑在 Worker
// - renderSub：纯计算渲染（解析/去重/分组/patch），可跑在 Durable Object
// - buildSub：保留 Go 版入口形态的组合包装（= loadInputs + renderSub）

import type { Document } from 'yaml';
import { parseDocument, isMap, isSeq, isScalar } from 'yaml';
import {
  BuiltSub,
  parseYAMLDocument,
  hasYAMLPath,
  getYAMLPath,
  isNullYAMLNode,
  findMappingValue,
  findYAMLSequenceMappingByStringField,
  setYAMLPath,
  setYAMLMappingField,
  appendYAMLSequenceValue,
  ensureYAMLSequencePath,
  ensureYAMLMappingPath,
} from './yaml-patch';
import type { GeneratedConfig, GeneratedGroup, GeneratedRulePatch } from './generated-config';
import { sortGeneratedGroups } from './generated-config';
import { addProxy, getContryName } from './country';
import { prependRuleProvider, appenddRuleProvider, prependRules, appendRules } from './rules';
import { loadTemplate } from './template';
import { goUnescape } from './parser/go-url';
import { getAllPrefixes, parseProxies } from './parser';
import { decodeBase64 } from './utils/base64';
import { sha224Hex } from './utils/sha224';
import { marshalProxyKey, proxyFromYamlValue } from './model/proxy/marshal';
import type { Proxy } from './model/proxy/types';
import type { ConvertConfig } from './model/convert-config';
import {
  newError,
  newRegexInvalidError,
  newSubscriptionLoadError,
  newSubscriptionParseError,
  newTemplateLoadError,
  newTemplateParseError,
} from './errors';

export interface SubscriptionLoadOptions {
  refresh: boolean;
  userAgent: string;
  cacheExpire: number;
  retryTimes: number;
}

export interface CoreDeps {
  /** 拉取订阅（含缓存策略，由 infra 提供）；返回解码后的文本内容。 */
  loadSubscription(url: string, opts: SubscriptionLoadOptions): Promise<string>;
  /** HEAD 请求取 subscription-userinfo 响应头（由 infra 提供）。 */
  fetchSubscriptionUserInfo(url: string, userAgent: string, retryTimes: number): Promise<string>;
  /** 对应 Go logger.Logger.Debug（可选）。 */
  debug?: (message: string, fields?: Record<string, unknown>) => void;
}

/** 渲染所需的最小依赖（renderSub 纯计算，只需要日志）。 */
export interface RenderDeps {
  debug?: (message: string, fields?: Record<string, unknown>) => void;
}

/** Worker 侧 I/O 的产物：渲染所需的全部文本输入。 */
export interface LoadedInputs {
  /** 模板文本（内置模板查找或 URL 拉取已完成）。 */
  templateText: string;
  /** 订阅文本，与 query.subscriptions 一一对应（同序同长度）。 */
  subscriptionTexts: string[];
}

function msg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** 对应 Go BuildSub：保留 Go 版入口形态的组合包装（loadInputs + renderSub）。 */
export async function buildSub(
  clashType: number,
  query: ConvertConfig,
  template: string,
  cacheExpire: number,
  retryTimes: number,
  deps: CoreDeps,
): Promise<BuiltSub> {
  const inputs = await loadInputs(query, template, cacheExpire, retryTimes, deps);
  return renderSub(clashType, query, inputs, deps);
}

/**
 * I/O 层（Worker 侧）：加载模板文本，再按 query.subscriptions 顺序预取全部订阅文本。
 * 错误语义与 Go 版一致：模板加载失败 → TEMPLATE_LOAD_FAILED，订阅加载失败 → SUBSCRIPTION_LOAD_FAILED。
 * 串行拉取（保持 Go 版顺序与「首错即止」语义）。
 */
export async function loadInputs(
  query: ConvertConfig,
  template: string,
  cacheExpire: number,
  retryTimes: number,
  deps: CoreDeps,
): Promise<LoadedInputs> {
  const log = deps.debug ?? (() => {});

  const templateText = await loadTemplateText(query, template, cacheExpire, retryTimes, deps, log);

  const subscriptionTexts: string[] = [];
  for (const subscriptionURL of query.subscriptions ?? []) {
    try {
      subscriptionTexts.push(
        await deps.loadSubscription(subscriptionURL, {
          refresh: query.refresh,
          userAgent: query.userAgent,
          cacheExpire,
          retryTimes,
        }),
      );
    } catch (e) {
      log('load subscription failed', { url: subscriptionURL, error: msg(e) });
      throw newSubscriptionLoadError(subscriptionURL, e);
    }
  }

  return { templateText, subscriptionTexts };
}

/** 对应 Go loadTemplateDocument 的加载部分：URL 拉取或内置模板查找（不含 YAML 解析）。 */
async function loadTemplateText(
  query: ConvertConfig,
  template: string,
  cacheExpire: number,
  retryTimes: number,
  deps: CoreDeps,
  log: (message: string, fields?: Record<string, unknown>) => void,
): Promise<string> {
  let t = template;
  if (query.template !== '') {
    t = query.template;
  }
  if (t.startsWith('http')) {
    try {
      return await deps.loadSubscription(t, {
        refresh: query.refresh,
        userAgent: query.userAgent,
        cacheExpire,
        retryTimes,
      });
    } catch (e) {
      log('load template failed', { template: t, error: msg(e) });
      throw newTemplateLoadError(t, e);
    }
  }
  // Go：url.QueryUnescape(template) → LoadTemplate(unescape)
  let unescaped: string;
  try {
    unescaped = goUnescape(t, 'query');
  } catch (e) {
    throw newTemplateLoadError(t, e);
  }
  try {
    return loadTemplate(unescaped);
  } catch (e) {
    log('load template failed', { template: t, error: msg(e) });
    throw newTemplateLoadError(unescaped, e);
  }
}

/**
 * 纯计算渲染（无 I/O；可运行在 Worker 或 Durable Object 内）：
 * 模板 YAML 解析 → overlay 提取 → 订阅解析/标准化 → 国家分组 → 合并 → 规则 patch → 写回模板树。
 * 输入由 loadInputs 备好；错误语义与 Go BuildSub 一致。
 */
export function renderSub(
  clashType: number,
  query: ConvertConfig,
  inputs: LoadedInputs,
  deps: RenderDeps = {},
): BuiltSub {
  const log = deps.debug ?? (() => {});

  // 1. 解析模板文档（对应 loadTemplateDocument 的解析部分）
  let templateDoc: Document;
  const templateBytes = inputs.templateText;
  try {
    templateDoc = parseYAMLDocument(templateBytes);
  } catch (e) {
    log('parse template yaml node failed', { error: msg(e) });
    throw newTemplateParseError(templateBytes, e);
  }

  // 2. 提取模板叠加层（对应 extractTemplateOverlay）
  let temp: GeneratedConfig;
  try {
    temp = extractTemplateOverlay(templateDoc);
  } catch (e) {
    log('extract template overlay failed', { error: msg(e) });
    throw newTemplateParseError(templateBytes, e);
  }

  // 3. 汇总节点（对应 collectQueryProxies）
  let proxyList = collectQueryProxies(query, inputs.subscriptionTexts, deps);

  // 4. 标准化（对应 normalizeProxyList）
  proxyList = normalizeProxyList(query, proxyList);

  // 5. 生成新内容（国家组等，对应 buildGeneratedConfig）
  const generated = buildGeneratedConfig(clashType, query, proxyList);

  // 6. 合并模板叠加层与生成结果（对应 MergeSubAndTemplate）
  mergeSubAndTemplate(temp, generated, query.ignoreCountryGroup);

  // 7. 规则 patch（对应 applyRulePatches / buildRuleProviderPatches）
  applyRulePatches(temp, query);
  const addedRuleProviders = buildRuleProviderPatches(query);

  // 8. 写回模板树（对应三个 mergeTemplate* 与 rules/rule-providers patch）
  try {
    mergeTemplateProxies(templateDoc, generated.proxy);
  } catch (e) {
    throw newError('CONFIG_INVALID', 'failed to update template path: proxies', e);
  }

  try {
    mergeTemplateProxyGroups(templateDoc, temp.proxyGroup);
  } catch (e) {
    throw newError('CONFIG_INVALID', 'failed to update template path: proxy-groups', e);
  }

  const rulesChanged =
    (query.rules !== null && query.rules.length !== 0) ||
    (query.ruleProviders !== null && query.ruleProviders.length !== 0);
  if (rulesChanged) {
    try {
      setYAMLPath(templateDoc, 'rules', temp.rule);
    } catch (e) {
      throw newError('CONFIG_INVALID', 'failed to update template path: rules', e);
    }
  }

  if (query.ruleProviders !== null && query.ruleProviders.length !== 0) {
    try {
      mergeTemplateRuleProviders(templateDoc, addedRuleProviders);
    } catch (e) {
      throw newError('CONFIG_INVALID', 'failed to update template path: rule-providers', e);
    }
  }

  return new BuiltSub(templateDoc);
}

// --- 模板叠加层 ---

function extractTemplateOverlay(templateDoc: Document): GeneratedConfig {
  const overlay: GeneratedConfig = { proxy: [], proxyGroup: [], rule: [] };

  decodeOptionalYAMLPath(templateDoc, 'proxy-groups', (node) => {
    overlay.proxyGroup = decodeGeneratedGroups(node);
  });
  decodeOptionalYAMLPath(templateDoc, 'rules', (node) => {
    overlay.rule = decodeStringList(node);
  });

  return overlay;
}

/** 对应 Go decodeOptionalYAMLPath：路径存在且非 null 才解码；错误文案与 Go 一致。 */
function decodeOptionalYAMLPath(
  doc: Document,
  path: string,
  apply: (node: import('yaml').Node) => void,
): void {
  const node = getYAMLPath(doc, path);
  if (node === null || isNullYAMLNode(node)) {
    return;
  }
  try {
    apply(node);
  } catch (e) {
    throw new Error(`decode template path ${JSON.stringify(path)} failed: ${msg(e)}`);
  }
}

/** 将模板 proxy-groups 节点解码为 generatedGroup 列表（镜像 yaml.v3 struct 解码）。 */
function decodeGeneratedGroups(node: import('yaml').Node): GeneratedGroup[] {
  if (!isSeq(node)) {
    throw new Error('cannot unmarshal into []generatedGroup');
  }
  const groups: GeneratedGroup[] = [];
  for (const item of node.items) {
    if (!isMap(item)) {
      throw new Error('cannot unmarshal into generatedGroup');
    }
    const obj = item as import('yaml').YAMLMap;
    const group: GeneratedGroup = {};
    for (const pair of obj.items) {
      if (!isScalar(pair.key)) continue;
      const key = String(pair.key.value);
      switch (key) {
        case 'type':
        case 'name':
        case 'url':
          group[key === 'type' ? 'type' : key === 'name' ? 'name' : 'url'] = decodeGroupString(pair.value as import('yaml').Node);
          break;
        case 'proxies':
          if (!isNullYAMLNode(pair.value as import('yaml').Node)) {
            group.proxies = decodeStringList(pair.value as import('yaml').Node);
          }
          break;
        case 'interval':
        case 'tolerance':
          if (key === 'interval') {
            group.interval = decodeGroupInt(pair.value as import('yaml').Node);
          } else {
            group.tolerance = decodeGroupInt(pair.value as import('yaml').Node);
          }
          break;
        case 'lazy':
          group.lazy = decodeGroupBool(pair.value as import('yaml').Node);
          break;
        default:
          // 未知字段丢弃（与 Go struct 解码一致）
          break;
      }
    }
    groups.push(group);
  }
  return groups;
}

function decodeGroupString(node: import('yaml').Node): string {
  if (!isScalar(node)) {
    throw new Error('cannot unmarshal collection into string');
  }
  if (node.value === null) {
    throw new Error('cannot unmarshal !!null into string');
  }
  return String(node.value);
}

function decodeGroupInt(node: import('yaml').Node): number {
  if (!isScalar(node)) {
    throw new Error('cannot unmarshal collection into int');
  }
  if (node.value === null) {
    throw new Error('cannot unmarshal !!null into int');
  }
  const n = Number(node.value);
  if (Number.isNaN(n)) {
    throw new Error(`cannot unmarshal ${JSON.stringify(String(node.value))} into int`);
  }
  return Math.trunc(n);
}

function decodeGroupBool(node: import('yaml').Node): boolean {
  if (!isScalar(node)) {
    throw new Error('cannot unmarshal collection into bool');
  }
  if (node.value === null) {
    throw new Error('cannot unmarshal !!null into bool');
  }
  if (typeof node.value !== 'boolean') {
    throw new Error('cannot unmarshal into bool');
  }
  return node.value;
}

function decodeStringList(node: import('yaml').Node): string[] {
  if (!isSeq(node)) {
    throw new Error('cannot unmarshal into []string');
  }
  return node.items.map((item) => {
    if (!isScalar(item)) {
      throw new Error('cannot unmarshal collection into string');
    }
    if (item.value === null) {
      throw new Error('cannot unmarshal !!null into string');
    }
    return String(item.value);
  });
}

// --- 节点汇总与标准化 ---

function collectQueryProxies(
  query: ConvertConfig,
  subscriptionTexts: string[],
  deps: RenderDeps,
): Proxy[] {
  const subscriptions = query.subscriptions ?? [];
  if (subscriptionTexts.length !== subscriptions.length) {
    // loadInputs 契约：文本与 URL 一一对应；数量不符说明调用方（Worker↔DO 边界）传错
    throw new Error('subscriptionTexts 数量与 subscriptions 不匹配');
  }

  const proxyList: Proxy[] = [];
  for (let i = 0; i < subscriptions.length; i++) {
    const subUrl = subscriptions[i];
    const newProxies = parseSubscriptionProxies(subscriptionTexts[i], query.useUDP, subUrl, deps);

    // 订阅 URL 的 # 后缀作为节点名前缀（Go：loadSubscriptionProxies）
    let subName = '';
    if (subUrl.includes('#')) {
      subName = subUrl.slice(subUrl.lastIndexOf('#') + 1);
    }
    if (subName !== '') {
      for (const proxy of newProxies) {
        proxy.subName = subName;
      }
    }

    proxyList.push(...newProxies);
  }
  if (query.proxies !== null && query.proxies.length !== 0) {
    const p = parseProxies({ useUDP: query.useUDP }, ...query.proxies);
    proxyList.push(...p);
  }
  return proxyList;
}

/**
 * 对应 Go parseSubscriptionProxies：按“Clash YAML → URI 列表 → Base64 文本”顺序容错解析。
 * 任一形态解析失败会回退到下一形态；全部失败抛 SUBSCRIPTION_PARSE_FAILED。
 */
function parseSubscriptionProxies(
  data: string,
  useUDP: boolean,
  subscriptionURL: string,
  deps: RenderDeps,
): Proxy[] {
  // 1. Clash YAML（对应 yaml.Unmarshal(data, &proxyListDoc)）
  const yamlResult = tryParseClashYAMLProxies(data);
  if (yamlResult !== FALLBACK) {
    return yamlResult;
  }

  // 2. URI 前缀正则（忠实移植 Go 的 "(" + Join(prefixes, "|") + ")://" 形态）
  const prefixes = getAllPrefixes();
  let reg: RegExp;
  try {
    reg = new RegExp('(' + prefixes.join('|') + ')://');
  } catch (e) {
    deps.debug?.('compile regex failed', { error: msg(e) });
    throw newRegexInvalidError('prefix', e);
  }
  if (reg.test(data)) {
    return parseProxies({ useUDP }, ...data.split('\n'));
  }

  // 3. Base64（Go：DecodeBase64(string(data), false)——标准字母表）
  let base64Text: string;
  try {
    base64Text = decodeBase64(data, false);
  } catch (e) {
    deps.debug?.('parse subscription failed', {
      url: subscriptionURL,
      data,
      error: msg(e),
    });
    throw newSubscriptionParseError(data, e);
  }

  return parseProxies({ useUDP }, ...base64Text.split('\n'));
}

const FALLBACK = Symbol('fallback');
/**
 * Clash YAML 订阅的 typed 解析：
 * - 非 mapping / 解析错误 / proxies 非序列 → FALLBACK（触发后续形态）
 * - mapping 但无 proxies（或为 null）→ 空列表且不报错（Go 同款行为：
 *   任意合法 YAML mapping 都能解码进 proxyListDoc，proxies 缺失即空）
 * - 节点解码错误 → FALLBACK
 */
function tryParseClashYAMLProxies(data: string): Proxy[] | typeof FALLBACK {
  try {
    const doc = parseDocument(data);
    if (doc.errors.length > 0) {
      return FALLBACK;
    }
    const contents = doc.contents;
    if (!isMap(contents)) {
      return FALLBACK;
    }
    const proxiesNode = findMappingValue(contents as import('yaml').YAMLMap, 'proxies');
    if (proxiesNode === null || isNullYAMLNode(proxiesNode)) {
      return [];
    }
    if (!isSeq(proxiesNode)) {
      return FALLBACK;
    }
    const result: Proxy[] = [];
    for (const item of (proxiesNode as import('yaml').YAMLSeq).items) {
      // toJS 解析别名并转为普通 JS 值（需要文档上下文）；类型校验由 proxyFromYamlValue 完成
      result.push(proxyFromYamlValue((item as import('yaml').Node).toJS(doc)));
    }
    return result;
  } catch {
    return FALLBACK;
  }
}

function normalizeProxyList(query: ConvertConfig, proxyList: Proxy[]): Proxy[] {
  applySubscriptionPrefixes(proxyList);

  let list = dedupeProxies(proxyList);
  list = removeProxiesByPattern(list, query.remove);
  list = replaceProxyNames(list, query.replace);
  ensureUniqueProxyNames(list);
  trimProxyNames(list);
  return list;
}

function applySubscriptionPrefixes(proxyList: Proxy[]): void {
  for (const proxy of proxyList) {
    if (proxy.subName !== undefined && proxy.subName !== '') {
      proxy.name = proxy.subName.trim() + ' ' + proxy.name.trim();
    }
  }
}

/** 对应 Go dedupeProxies：通过 YAML 序列化结果判定节点是否完全相同。 */
function dedupeProxies(proxyList: Proxy[]): Proxy[] {
  const seen = new Set<string>();
  const result: Proxy[] = [];
  for (const proxy of proxyList) {
    let key: string;
    try {
      key = marshalProxyKey(proxy);
    } catch (e) {
      throw new Error('marshal proxy failed: ' + msg(e));
    }
    if (!seen.has(key)) {
      seen.add(key);
      result.push(proxy);
    }
  }
  return result;
}

function removeProxiesByPattern(proxyList: Proxy[], pattern: string): Proxy[] {
  if (pattern.trim() === '') {
    return proxyList;
  }
  let removeReg: RegExp;
  try {
    removeReg = new RegExp(pattern);
  } catch (e) {
    throw newRegexInvalidError('remove', e);
  }
  return proxyList.filter((proxy) => !removeReg.test(proxy.name));
}

function replaceProxyNames(
  proxyList: Proxy[],
  replacements: Record<string, string> | null,
): Proxy[] {
  const entries = Object.entries(replacements ?? {});
  if (entries.length === 0) {
    return proxyList;
  }
  // Go 的 map 迭代是随机序；TS 按插入序确定化（多 pattern 时结果可能不同于 Go 的某次运行）
  for (const [pattern, replacement] of entries) {
    let testReg: RegExp;
    let replaceReg: RegExp;
    try {
      testReg = new RegExp(pattern);
      replaceReg = new RegExp(pattern, 'g');
    } catch (e) {
      throw newRegexInvalidError('replace', e);
    }
    for (const proxy of proxyList) {
      if (testReg.test(proxy.name)) {
        proxy.name = proxy.name.replace(replaceReg, replacement);
      }
    }
  }
  return proxyList;
}

function ensureUniqueProxyNames(proxyList: Proxy[]): void {
  const names = new Map<string, number>();
  for (const proxy of proxyList) {
    const existing = names.get(proxy.name);
    if (existing !== undefined) {
      names.set(proxy.name, existing + 1);
      proxy.name = proxy.name + ' ' + String(existing + 1);
    } else {
      names.set(proxy.name, 0);
    }
  }
}

function trimProxyNames(proxyList: Proxy[]): void {
  for (const proxy of proxyList) {
    proxy.name = proxy.name.trim();
  }
}

// --- 生成内容 ---

function buildGeneratedConfig(
  clashType: number,
  query: ConvertConfig,
  proxyList: Proxy[],
): GeneratedConfig {
  const generated: GeneratedConfig = { proxy: [], proxyGroup: [], rule: [] };
  addProxy(generated, query.autoTest, query.lazy, clashType, proxyList);
  sortGeneratedGroups(generated.proxyGroup, query.sort);
  return generated;
}

// --- 规则 patch ---

function applyRulePatches(temp: GeneratedConfig, query: ConvertConfig): void {
  for (const v of query.rules ?? []) {
    if (v.prepend) {
      prependRules(temp, v.rule);
    } else {
      appendRules(temp, v.rule);
    }
  }
  for (const v of query.ruleProviders ?? []) {
    if (v.prepend) {
      prependRuleProvider(temp, v.name, v.group);
    } else {
      appenddRuleProvider(temp, v.name, v.group);
    }
  }
}

/** 对应 Go buildRuleProviderPatches：rule-provider 参数 → YAML patch payload。
 * path 中的 hash 是 sha224（Go 版用 sha256.Sum224），用户可见输出必须一致。 */
function buildRuleProviderPatches(query: ConvertConfig): Map<string, GeneratedRulePatch> {
  const patches = new Map<string, GeneratedRulePatch>();
  if (query.ruleProviders === null || query.ruleProviders.length === 0) {
    return patches;
  }
  for (const v of query.ruleProviders) {
    const hash = sha224Hex(v.url);
    patches.set(v.name, {
      type: 'http',
      behavior: v.behavior,
      url: v.url,
      path: './' + hash + '.yaml',
      interval: 3600,
    });
  }
  return patches;
}

// --- 模板树写回 ---

/** 对应 Go mergeTemplateProxies：把生成节点追加到模板 proxies 末尾。 */
function mergeTemplateProxies(templateDoc: Document, generated: Proxy[]): void {
  if (generated.length === 0 && !hasYAMLPath(templateDoc, 'proxies')) {
    return;
  }
  const proxiesNode = ensureYAMLSequencePath(templateDoc, 'proxies');
  for (const proxy of generated) {
    appendYAMLSequenceValue(proxiesNode, proxy);
  }
}

/**
 * 对应 Go mergeTemplateProxyGroups：
 * 1. 国家组：同名已存在则跳过，否则追加
 * 2. 非国家组：同名已存在且含 proxies 字段 → 仅覆盖 proxies；
 *    无 proxies 字段（如 use 型组）→ 不动（保留模板字段）
 */
function mergeTemplateProxyGroups(templateDoc: Document, groups: GeneratedGroup[]): void {
  if (groups.length === 0 && !hasYAMLPath(templateDoc, 'proxy-groups')) {
    return;
  }
  const groupNodes = ensureYAMLSequencePath(templateDoc, 'proxy-groups');
  for (const group of groups) {
    if (group.isCountry) {
      if (findYAMLSequenceMappingByStringField(groupNodes, 'name', group.name ?? '') !== null) {
        continue;
      }
      appendYAMLSequenceValue(groupNodes, group);
      continue;
    }
    const existing = findYAMLSequenceMappingByStringField(groupNodes, 'name', group.name ?? '');
    if (existing === null) {
      appendYAMLSequenceValue(groupNodes, group);
      continue;
    }
    if (findMappingValue(existing, 'proxies') === null) {
      continue;
    }
    setYAMLMappingField(existing, 'proxies', group.proxies ?? []);
  }
}

/** 对应 Go mergeTemplateRuleProviders：字段级 patch，保留模板中已有 provider 的未知字段。 */
function mergeTemplateRuleProviders(
  templateDoc: Document,
  providers: Map<string, GeneratedRulePatch>,
): void {
  if (providers.size === 0 && !hasYAMLPath(templateDoc, 'rule-providers')) {
    return;
  }
  const providerNodes = ensureYAMLMappingPath(templateDoc, 'rule-providers');
  for (const [name, provider] of providers) {
    const existing = findMappingValue(providerNodes, name);
    if (existing !== null && isMap(existing)) {
      setYAMLMappingField(existing, 'type', provider.type ?? '');
      setYAMLMappingField(existing, 'behavior', provider.behavior ?? '');
      setYAMLMappingField(existing, 'url', provider.url ?? '');
      setYAMLMappingField(existing, 'path', provider.path ?? '');
      setYAMLMappingField(existing, 'interval', provider.interval ?? 0);
      if ((provider.format ?? '') !== '') {
        setYAMLMappingField(existing, 'format', provider.format ?? '');
      }
      continue;
    }
    setYAMLMappingField(providerNodes, name, provider);
  }
}

// --- 合并叠加层与生成结果 ---

const PLACEHOLDER_RE = /<(.*?)>/;
const utf8EncoderForLength = new TextEncoder();

/**
 * 对应 Go MergeSubAndTemplate：展开模板组中的 <all>/<countries>/<XX> 占位符，
 * 并把生成的国家组追加到模板组之后（ignoreCountryGroup 时跳过国家组相关逻辑）。
 */
export function mergeSubAndTemplate(
  temp: GeneratedConfig,
  sub: GeneratedConfig,
  igcg: boolean,
): void {
  const countryGroupNames: string[] = [];
  for (const proxyGroup of sub.proxyGroup) {
    if (proxyGroup.isCountry) {
      countryGroupNames.push(proxyGroup.name ?? '');
    }
  }
  const proxyNames: string[] = [];
  for (const proxy of sub.proxy) {
    proxyNames.push(proxy.name);
  }

  for (let i = 0; i < temp.proxyGroup.length; i++) {
    if (temp.proxyGroup[i].isCountry) {
      continue;
    }
    const newProxies: string[] = [];
    const countryGroupMap = new Map<string, GeneratedGroup>();
    for (const v of sub.proxyGroup) {
      if (v.isCountry) {
        countryGroupMap.set(v.name ?? '', v);
      }
    }
    for (const entry of temp.proxyGroup[i].proxies ?? []) {
      if (PLACEHOLDER_RE.test(entry)) {
        const key = PLACEHOLDER_RE.exec(entry)?.[1] ?? '';
        switch (key) {
          case 'all':
            newProxies.push(...proxyNames);
            break;
          case 'countries':
            if (!igcg) {
              newProxies.push(...countryGroupNames);
            }
            break;
          default:
            if (!igcg) {
              // Go：len(key) == 2 是字节长度；等价用 UTF-8 字节长度
              if (utf8EncoderForLength.encode(key).length === 2) {
                const group = countryGroupMap.get(getContryName(key));
                newProxies.push(...(group?.proxies ?? []));
              }
            }
            break;
        }
      } else {
        newProxies.push(entry);
      }
    }
    temp.proxyGroup[i].proxies = newProxies;
  }
  if (!igcg) {
    temp.proxyGroup.push(...sub.proxyGroup);
  }
}
