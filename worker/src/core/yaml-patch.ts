// 对应 Go common/yaml_patch.go + common/generated_config.go 的 YAML 树操作部分。
//
// Go 版基于 yaml.v3 的 yaml.Node（MappingNode.Content 为 [k,v,k,v] 交替数组）；
// eemeli/yaml 2.x 的 YAMLMap.items 为 Pair[]，结构不同但语义一一对应。
// 所有“定点 patch”操作（找节点/写节点/追加序列）都直接操作节点树，
// 模板中未建模的字段与注释因此得以保留（sub_test.go 的核心断言）。

import {
  Document,
  Pair,
  parseDocument,
  stringify,
  isMap,
  isSeq,
  isScalar,
  type Node,
  type YAMLMap,
  type YAMLSeq,
} from 'yaml';
import {
  YAML_OUTPUT,
  emptyMapping,
  emptySequence,
  isZeroValue,
  makeBoolScalar,
  makeKeyScalar,
  makeNumberScalar,
  makeStringScalar,
} from './yaml-nodes';
import { proxyToYamlMap } from './model/proxy/marshal';
import { PROTOCOL_SPECS } from './model/proxy/fields';
import type { Proxy } from './model/proxy/types';
import type { GeneratedGroup, GeneratedRulePatch } from './generated-config';

/** 可编码为 YAML 节点的值（对应 Go encodeYAMLNode 的 any 入参）。 */
export type YamlEncodable =
  | string
  | number
  | boolean
  | string[]
  | Proxy
  | GeneratedGroup
  | GeneratedRulePatch;

/**
 * 对应 Go BuiltSub：保存最终 YAML 树，输出时直接序列化，避免 struct round-trip 丢未知字段。
 */
export class BuiltSub {
  constructor(private root: Document | null) {}

  /** 对应 Go MarshalYAML + yaml.Marshal：序列化整棵树。 */
  marshalYAML(): string {
    if (!this.root || this.root.contents === null || this.root.contents === undefined) {
      return 'null\n'; // Go：Marshal(nil) → "null\n"
    }
    return stringify(this.root.contents as Node, YAML_OUTPUT);
  }

  /** 对应 Go MarshalNodeListYAML：从最终树中提取 proxies 节点，构造 nodeList 输出。 */
  marshalNodeListYAML(): string {
    const proxiesNode = this.root ? getYAMLPath(this.root, 'proxies') : null;
    const root = emptyMapping();
    if (proxiesNode !== null && !isNullYAMLNode(proxiesNode)) {
      setMappingValue(root, 'proxies', cloneYAMLNode(proxiesNode));
    }
    const doc = new Document();
    doc.contents = root;
    return stringify(doc, YAML_OUTPUT);
  }
}

/**
 * 对应 Go ParseYAMLDocument：解析为 DocumentNode 并确保根是 mapping。
 * eemeli 的 parseDocument 不抛错（错误收集在 doc.errors），这里显式检查。
 */
export function parseYAMLDocument(data: string): Document {
  const doc = parseDocument(data);
  if (doc.errors.length > 0) {
    throw doc.errors[0];
  }
  rootMappingNode(doc);
  return doc;
}

/** 对应 Go rootMappingNode：把文档根整理成可操作的 mapping 节点（就地修正空文档）。 */
function rootMappingNode(doc: Document): YAMLMap {
  if (!doc) {
    throw new Error('yaml document is nil');
  }
  if (doc.contents === null || doc.contents === undefined) {
    // Go：空文档 → 补一个空 MappingNode
    doc.contents = emptyMapping();
  }
  const root = doc.contents as Node;
  if (!isMap(root)) {
    throw new Error('yaml root must be a mapping node');
  }
  return root as YAMLMap;
}

/** 对应 Go isNullYAMLNode：null/未初始化/!!null 标量都按缺失处理。 */
export function isNullYAMLNode(node: Node | null | undefined): boolean {
  if (node === null || node === undefined) return true;
  return isScalar(node) && node.value === null;
}

/** 对应 Go HasYAMLPath。 */
export function hasYAMLPath(doc: Document, path: string): boolean {
  try {
    return getYAMLPath(doc, path) !== null;
  } catch {
    return false;
  }
}

/** 对应 Go GetYAMLPath：点路径逐层下钻（仅 mapping）；不存在返回 null。 */
export function getYAMLPath(doc: Document, path: string): Node | null {
  const segments = splitYAMLPath(path);
  if (segments.length === 0) {
    throw new Error('yaml path is empty');
  }
  let current: Node = rootMappingNode(doc);
  for (const segment of segments) {
    const next = findMappingValue(current, segment);
    if (next === null) {
      return null;
    }
    current = next;
  }
  return current;
}

/** 对应 Go SetYAMLPath：点路径写值；缺失中间层自动补 mapping。
 * 注意：与 ensure* 不同，Go 版对“存在但为 null 的中间层”报错（Kind != Mapping）。 */
export function setYAMLPath(doc: Document, path: string, value: YamlEncodable): void {
  const segments = splitYAMLPath(path);
  if (segments.length === 0) {
    throw new Error('yaml path is empty');
  }
  let current = rootMappingNode(doc);
  for (let idx = 0; idx < segments.length - 1; idx++) {
    const segment = segments[idx];
    let next = findMappingValue(current, segment);
    if (next === null) {
      next = emptyMapping();
      setMappingValue(current, segment, next);
    }
    if (!isMap(next)) {
      throw new Error(
        `yaml path ${JSON.stringify(path)} segment ${JSON.stringify(segments.slice(0, idx + 1).join('.'))} is not a mapping`,
      );
    }
    current = next as YAMLMap;
  }
  const encoded = encodeYAMLValue(value);
  setMappingValue(current, segments[segments.length - 1], encoded);
}

/** 对应 Go EnsureYAMLSequencePath。 */
export function ensureYAMLSequencePath(doc: Document, path: string): YAMLSeq {
  return ensureYAMLPathKind(doc, path, 'seq') as YAMLSeq;
}

/** 对应 Go EnsureYAMLMappingPath。 */
export function ensureYAMLMappingPath(doc: Document, path: string): YAMLMap {
  return ensureYAMLPathKind(doc, path, 'map') as YAMLMap;
}

function ensureYAMLPathKind(doc: Document, path: string, kind: 'seq' | 'map'): Node {
  const segments = splitYAMLPath(path);
  if (segments.length === 0) {
    throw new Error('yaml path is empty');
  }
  let current = rootMappingNode(doc);
  for (let idx = 0; idx < segments.length - 1; idx++) {
    const segment = segments[idx];
    let next = findMappingValue(current, segment);
    // 与 SetYAMLPath 的差异：null 中间层在这里会被重建（Go ensureYAMLPathKind 同款）
    if (next === null || isNullYAMLNode(next)) {
      next = emptyMapping();
      setMappingValue(current, segment, next);
    }
    if (!isMap(next)) {
      throw new Error(
        `yaml path ${JSON.stringify(path)} segment ${JSON.stringify(segments.slice(0, idx + 1).join('.'))} is not a mapping`,
      );
    }
    current = next as YAMLMap;
  }
  const lastSegment = segments[segments.length - 1];
  let node = findMappingValue(current, lastSegment);
  if (node === null || isNullYAMLNode(node)) {
    node = kind === 'seq' ? emptySequence() : emptyMapping();
    setMappingValue(current, lastSegment, node);
  }
  if (kind === 'seq' ? !isSeq(node) : !isMap(node)) {
    throw new Error(
      `yaml path ${JSON.stringify(path)} is not a ${kind === 'seq' ? 'sequence' : 'mapping'}`,
    );
  }
  return node;
}

/** 对应 Go SetYAMLMappingField。 */
export function setYAMLMappingField(node: Node | null, key: string, value: YamlEncodable): void {
  if (!node || !isMap(node)) {
    throw new Error('yaml node is not a mapping');
  }
  setMappingValue(node as YAMLMap, key, encodeYAMLValue(value));
}

/** 对应 Go AppendYAMLSequenceValue。 */
export function appendYAMLSequenceValue(node: Node | null, value: YamlEncodable): void {
  if (!node || !isSeq(node)) {
    throw new Error('yaml node is not a sequence');
  }
  (node as YAMLSeq).items.push(encodeYAMLValue(value));
}

/**
 * 对应 Go FindYAMLSequenceMappingByStringField：
 * 在序列中查找指定字段等于目标值的 mapping 元素。
 */
export function findYAMLSequenceMappingByStringField(
  node: Node | null,
  field: string,
  value: string,
): Node | null {
  if (!node || !isSeq(node)) {
    return null;
  }
  for (const item of (node as YAMLSeq).items) {
    if (!isMap(item)) continue;
    const fieldNode = findMappingValue(item as YAMLMap, field);
    if (!fieldNode || !isScalar(fieldNode)) continue;
    if (fieldNode.value === value) {
      return item;
    }
  }
  return null;
}

/** 对应 Go findMappingValue（导出供 merge 逻辑复用）。 */
export function findMappingValue(node: Node | null, key: string): Node | null {
  if (!node || !isMap(node)) {
    return null;
  }
  for (const pair of (node as YAMLMap).items) {
    if (isScalar(pair.key) && pair.key.value === key) {
      return (pair.value as Node) ?? null;
    }
  }
  return null;
}

/** 对应 Go setMappingValue：存在则原位替换，否则末尾追加。 */
function setMappingValue(node: YAMLMap, key: string, value: Node): void {
  for (const pair of node.items) {
    if (isScalar(pair.key) && pair.key.value === key) {
      pair.value = value;
      return;
    }
  }
  node.items.push(new Pair(makeKeyScalar(key), value));
}

/** 对应 Go splitYAMLPath：点路径拆分，空片段忽略。 */
function splitYAMLPath(path: string): string[] {
  return path
    .split('.')
    .map((part) => part.trim())
    .filter((part) => part !== '');
}

/**
 * 对应 Go encodeYAMLNode：把普通值编码成 YAML 节点。
 * 值形态有限（string/number/bool/string[]/Proxy/GeneratedGroup/GeneratedRulePatch），
 * 按形态分发；Proxy 与 protocol type 重叠时以 PROTOCOL_SPECS 判定。
 */
function encodeYAMLValue(value: YamlEncodable): Node {
  if (typeof value === 'string') return makeStringScalar(value);
  if (typeof value === 'number') return makeNumberScalar(value);
  if (typeof value === 'boolean') return makeBoolScalar(value);
  if (Array.isArray(value)) {
    const seq = emptySequence();
    for (const item of value) {
      seq.items.push(encodeYAMLValue(item as YamlEncodable));
    }
    return seq;
  }
  const obj = value as Record<string, unknown>;
  const typeStr = obj.type;
  if (typeof typeStr === 'string' && PROTOCOL_SPECS[typeStr]) {
    return proxyToYamlMap(value as Proxy);
  }
  if ('behavior' in obj) {
    return generatedRulePatchToYamlMap(value as GeneratedRulePatch);
  }
  return generatedGroupToYamlMap(value as GeneratedGroup);
}

/** generatedGroup 序列化（字段顺序与 omitempty 对应 Go struct tag；lazy 无 omitempty 恒输出）。 */
export function generatedGroupToYamlMap(group: GeneratedGroup): YAMLMap {
  const map = emptyMapping();
  const pushString = (key: string, v: string | undefined): void => {
    if (isZeroValue(v)) return;
    map.items.push(new Pair(makeKeyScalar(key), makeStringScalar(v ?? '')));
  };
  pushString('type', group.type);
  pushString('name', group.name);
  if (!isZeroValue(group.proxies)) {
    const seq = emptySequence();
    for (const p of group.proxies ?? []) {
      seq.items.push(makeStringScalar(p));
    }
    map.items.push(new Pair(makeKeyScalar('proxies'), seq));
  }
  pushString('url', group.url);
  if (!isZeroValue(group.interval)) {
    map.items.push(new Pair(makeKeyScalar('interval'), makeNumberScalar(group.interval ?? 0)));
  }
  if (!isZeroValue(group.tolerance)) {
    map.items.push(new Pair(makeKeyScalar('tolerance'), makeNumberScalar(group.tolerance ?? 0)));
  }
  // Go：Lazy yaml:"lazy" 无 omitempty → 恒输出
  map.items.push(new Pair(makeKeyScalar('lazy'), makeBoolScalar(group.lazy ?? false)));
  return map;
}

/** generatedRulePatch 序列化（全字段 omitempty，字段顺序对应 Go struct tag）。 */
export function generatedRulePatchToYamlMap(patch: GeneratedRulePatch): YAMLMap {
  const map = emptyMapping();
  const push = (key: string, v: string | number | undefined): void => {
    if (isZeroValue(v)) return;
    map.items.push(
      new Pair(makeKeyScalar(key), typeof v === 'number' ? makeNumberScalar(v) : makeStringScalar(String(v))),
    );
  };
  push('type', patch.type);
  push('behavior', patch.behavior);
  push('url', patch.url);
  push('path', patch.path);
  push('interval', patch.interval);
  push('format', patch.format);
  return map;
}

/** 对应 Go cloneYAMLNode：深拷贝（eemeli 的 clone(true)）。 */
function cloneYAMLNode(node: Node): Node {
  const cloneable = node as Node & { clone?: (deep?: boolean) => Node };
  if (typeof cloneable.clone === 'function') {
    return cloneable.clone(true);
  }
  return node;
}
