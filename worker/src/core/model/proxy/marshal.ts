// Proxy 的 YAML 序列化/反序列化，对应 Go model/proxy/proxy.go 的
// MarshalYAML / UnmarshalYAML。字段顺序与 omitempty 语义由 fields.ts 规格表驱动。
//
// 反序列化（订阅 YAML 的 typed 解析）镜像 yaml.v3 的行为：
// - 未知字段丢弃（只读规格表内的键）
// - 标量→string 无类型检查（任何标量都取原始值）；null→string 报错
// - null→切片/map 视为 nil（不报错）；null→标量/结构体报错
// - 类型不匹配报错（触发上层的订阅解析回退链）
// - IntOrString：先按 YAML int 解析（含下划线/0x/0o/0b/浮点截断），
//   失败再按十进制 ParseInt，再失败报错（镜像 model/proxy/proxy.go 的双分支实现）

import { stringify, Scalar, YAMLMap, YAMLSeq, type Node } from 'yaml';
import {
  isZeroValue,
  makeBoolScalar,
  makeNumberScalar,
  makeNullScalar,
  makePair,
  makeStringScalar,
  emptyMapping,
  emptySequence,
} from '../../yaml-nodes';
import { PROTOCOL_SPECS, type FieldSpec } from './fields';
import { PROXY_TYPE_TO_PAYLOAD, type Proxy } from './types';

// --- Marshal（Go MarshalYAML 等价） ---

function encodeAnyValue(v: unknown): Node {
  if (v === null || v === undefined) return makeNullScalar();
  if (typeof v === 'string') return makeStringScalar(v);
  if (typeof v === 'number') return makeNumberScalar(v);
  if (typeof v === 'boolean') return makeBoolScalar(v);
  if (Array.isArray(v)) {
    const seq = emptySequence();
    for (const item of v) seq.items.push(encodeAnyValue(item));
    return seq;
  }
  if (typeof v === 'object') {
    return encodeObject(sortedObjectEntries(v as Record<string, unknown>));
  }
  return makeStringScalar(String(v));
}

function encodeObject(entries: readonly (readonly [string, unknown])[]): YAMLMap {
  const map = emptyMapping();
  for (const [k, v] of entries) {
    map.items.push(makePair(k, encodeAnyValue(v)));
  }
  return map;
}

/** yaml.v3 对 map 的键排序（keyList sort）；TS 用字符串序（UTF-16 码元序）。 */
function sortedObjectEntries<V>(obj: Record<string, V>): (readonly [string, V])[] {
  return Object.entries(obj).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function valueToNode(v: unknown, f: FieldSpec): Node {
  switch (f.kind) {
    case 'string':
      return makeStringScalar(v === undefined || v === null ? '' : String(v));
    case 'int':
      return makeNumberScalar(v === undefined || v === null ? 0 : Number(v));
    case 'bool':
      return makeBoolScalar(v === undefined || v === null ? false : Boolean(v));
    case 'intOrString':
      if (typeof v === 'string') return makeStringScalar(v);
      return makeNumberScalar(v === undefined || v === null ? 0 : Number(v));
    case 'stringList': {
      const seq = emptySequence();
      for (const item of (v as string[] | undefined) ?? []) {
        seq.items.push(makeStringScalar(item));
      }
      return seq;
    }
    case 'stringMap': {
      const map = emptyMapping();
      const src = (v as Record<string, string> | undefined) ?? {};
      for (const [k, val] of sortedObjectEntries(src)) {
        map.items.push(makePair(k, makeStringScalar(val)));
      }
      return map;
    }
    case 'stringListMap': {
      const map = emptyMapping();
      const src = (v as Record<string, string[]> | undefined) ?? {};
      for (const [k, val] of sortedObjectEntries(src)) {
        const seq = emptySequence();
        for (const item of val ?? []) seq.items.push(makeStringScalar(item));
        map.items.push(makePair(k, seq));
      }
      return map;
    }
    case 'anyMap':
      return encodeObject(sortedObjectEntries((v as Record<string, unknown> | undefined) ?? {}));
    case 'struct': {
      const map = emptyMapping();
      const src = (v as Record<string, unknown> | undefined) ?? {};
      for (const sf of f.spec ?? []) {
        const sv = src[sf.key];
        if (sf.omitEmpty && isZeroValue(sv)) continue;
        map.items.push(makePair(sf.yaml, valueToNode(sv, sf)));
      }
      return map;
    }
  }
}

/** 把 Proxy 序列化为 YAML mapping 节点（type/name 在前，协议字段按规格表顺序）。 */
export function proxyToYamlMap(proxy: Proxy): YAMLMap {
  const map = emptyMapping();
  map.items.push(makePair('type', makeStringScalar(proxy.type)));
  map.items.push(makePair('name', makeStringScalar(proxy.name)));
  const spec = PROTOCOL_SPECS[proxy.type];
  if (!spec) {
    throw new Error(`unsupported proxy type: ${proxy.type}`);
  }
  const payload = proxy[PROXY_TYPE_TO_PAYLOAD[proxy.type]] as Record<string, unknown> | undefined;
  for (const f of spec) {
    const v = payload?.[f.key];
    if (f.omitEmpty && isZeroValue(v)) continue;
    map.items.push(makePair(f.yaml, valueToNode(v, f)));
  }
  return map;
}

/** 去重用：对应 Go yaml.Marshal(proxy) 的字节串（indent 4，含尾随换行）。 */
export function marshalProxyKey(proxy: Proxy): string {
  return stringify(proxyToYamlMap(proxy), { indent: 4, lineWidth: 0 });
}

// --- Unmarshal（Go UnmarshalYAML 等价，输入为 toJS 后的普通 JS 值） ---

const NULL_STRINGS = new Set(['', '~', 'null', 'Null', 'NULL']);
const BOOL_STRINGS = new Set(['true', 'True', 'TRUE', 'false', 'False', 'FALSE']);
// yaml.v3 yamlStyleFloat
const YAML_STYLE_FLOAT_RE = /^[-+]?(\.[0-9]+|[0-9]+(\.[0-9]*)?)([eE][-+]?[0-9]+)?$/;

/** 镜像 yaml.v3 resolve 的 int/float 解析（用于字符串标量→数值）。 */
function tryResolveNumber(s: string): number | undefined {
  if (NULL_STRINGS.has(s) || BOOL_STRINGS.has(s)) return undefined;
  const plain = s.replace(/_/g, '');
  let m: RegExpExecArray | null;
  // ParseInt/ParseUint base 0：0x 十六进制、0o 八进制、0b 二进制、前导 0 八进制、十进制
  if ((m = /^([+-]?)(0[xX][0-9a-fA-F]+)$/.exec(plain))) {
    return applySign(m[1], parseInt(m[2].slice(2), 16));
  }
  if ((m = /^([+-]?)0[oO]([0-7]+)$/.exec(plain))) {
    return applySign(m[1], parseInt(m[2], 8));
  }
  if ((m = /^([+-]?)0[bB]([01]+)$/.exec(plain))) {
    return applySign(m[1], parseInt(m[2], 2));
  }
  if ((m = /^([+-]?)0([0-7]+)$/.exec(plain))) {
    return applySign(m[1], parseInt(m[2], 8));
  }
  if ((m = /^([+-]?[0-9]+)$/.exec(plain))) {
    const n = Number(plain);
    return Number.isSafeInteger(n) ? n : Math.trunc(n);
  }
  if (YAML_STYLE_FLOAT_RE.test(plain)) {
    const f = Number(plain);
    if (!Number.isNaN(f)) return f;
  }
  return undefined;
}

function applySign(sign: string, n: number): number | undefined {
  if (Number.isNaN(n)) return undefined;
  return sign === '-' ? -n : n;
}

/** Go strconv.ParseInt(s, 10, 64)：纯十进制（可带符号），无下划线/前缀。 */
function tryParseDecimalOnly(s: string): number | undefined {
  if (!/^[+-]?[0-9]+$/.test(s)) return undefined;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : Math.trunc(n);
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** 标量→string（yaml.v3：任何标量都取原始值；null 报错）。 */
function decodeScalarToString(v: unknown): string {
  if (v === null) {
    throw new Error('cannot unmarshal !!null into string');
  }
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  throw new Error('cannot unmarshal collection into string');
}

function decodeField(v: unknown, f: FieldSpec): unknown {
  switch (f.kind) {
    case 'string':
      return decodeScalarToString(v);
    case 'int': {
      if (v === null) throw new Error('cannot unmarshal !!null into int');
      if (typeof v === 'number') return Math.trunc(v);
      if (typeof v === 'boolean') throw new Error('cannot unmarshal !!bool into int');
      if (typeof v === 'string') {
        const n = tryResolveNumber(v);
        if (n === undefined) throw new Error(`cannot unmarshal !!str \`${v}\` into int`);
        return Math.trunc(n);
      }
      throw new Error('cannot unmarshal collection into int');
    }
    case 'bool': {
      if (v === null) throw new Error('cannot unmarshal !!null into bool');
      if (typeof v === 'boolean') return v;
      throw new Error('cannot unmarshal into bool');
    }
    case 'intOrString': {
      if (v === null) throw new Error('cannot unmarshal !!null into proxy.IntOrString');
      if (typeof v === 'number') return Math.trunc(v);
      if (typeof v === 'boolean') throw new Error('strconv.ParseInt: invalid syntax');
      if (typeof v === 'string') {
        // 分支 1：yaml.Unmarshal(value.Value, &intVal)
        const asInt = tryResolveNumber(v);
        if (asInt !== undefined) return Math.trunc(asInt);
        // 分支 2：ParseInt(strVal, 10, 64)，失败则报错
        const decimal = tryParseDecimalOnly(v);
        if (decimal !== undefined) return decimal;
        throw new Error(`strconv.ParseInt: parsing "${v}": invalid syntax`);
      }
      throw new Error('cannot unmarshal collection into proxy.IntOrString');
    }
    case 'stringList': {
      if (v === null) return undefined; // Go：null → nil 切片，无错误
      if (!Array.isArray(v)) throw new Error('cannot unmarshal into []string');
      return v.map((item) => {
        if (item === null) throw new Error('cannot unmarshal !!null into string');
        if (typeof item === 'string') return item;
        if (typeof item === 'number' || typeof item === 'boolean') return String(item);
        throw new Error('cannot unmarshal collection into string');
      });
    }
    case 'stringMap': {
      if (v === null) return undefined;
      if (!isPlainObject(v)) throw new Error('cannot unmarshal into map[string]string');
      const out: Record<string, string> = {};
      for (const [k, val] of Object.entries(v)) {
        out[k] = decodeScalarToString(val);
      }
      return out;
    }
    case 'stringListMap': {
      if (v === null) return undefined;
      if (!isPlainObject(v)) throw new Error('cannot unmarshal into map[string][]string');
      const out: Record<string, string[]> = {};
      for (const [k, val] of Object.entries(v)) {
        if (val === null) {
          out[k] = [];
          continue;
        }
        if (!Array.isArray(val)) throw new Error('cannot unmarshal into []string');
        out[k] = val.map((item) => {
          if (item === null) throw new Error('cannot unmarshal !!null into string');
          if (typeof item === 'string') return item;
          if (typeof item === 'number' || typeof item === 'boolean') return String(item);
          throw new Error('cannot unmarshal collection into string');
        });
      }
      return out;
    }
    case 'anyMap': {
      if (v === null) return undefined;
      if (!isPlainObject(v)) throw new Error('cannot unmarshal into map[string]any');
      return v;
    }
    case 'struct': {
      if (v === null) throw new Error('cannot unmarshal !!null into struct');
      if (!isPlainObject(v)) throw new Error('cannot unmarshal into struct');
      return decodePayload(v, f.spec ?? []);
    }
  }
}

function decodePayload(obj: Record<string, unknown>, spec: readonly FieldSpec[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of spec) {
    if (!(f.key in obj)) continue; // 缺失键 → 零值，不调用 Decode
    out[f.key] = decodeField(obj[f.key], f);
  }
  return out;
}

/**
 * 从 toJS 后的订阅 YAML 值构造 Proxy（对应 Go Proxy.UnmarshalYAML）。
 * 输入不是 mapping / type 不受支持 / 字段类型不匹配 → 抛错（触发上层回退）。
 */
export function proxyFromYamlValue(value: unknown): Proxy {
  if (!isPlainObject(value)) {
    throw new Error('cannot unmarshal into proxy.Proxy');
  }
  const typeRaw = value.type;
  let typeStr: string;
  if (typeRaw === undefined) {
    typeStr = '';
  } else if (typeRaw === null) {
    throw new Error('cannot unmarshal !!null into string');
  } else {
    typeStr = decodeScalarToString(typeRaw);
  }

  const nameRaw = value.name;
  let nameStr: string;
  if (nameRaw === undefined) {
    nameStr = '';
  } else if (nameRaw === null) {
    throw new Error('cannot unmarshal !!null into string');
  } else {
    nameStr = decodeScalarToString(nameRaw);
  }

  const payloadKey = PROXY_TYPE_TO_PAYLOAD[typeStr];
  const spec = PROTOCOL_SPECS[typeStr];
  if (!payloadKey || !spec) {
    throw new Error(`unsupported proxy type: ${typeStr}`);
  }
  const payload = decodePayload(value, spec);
  return { type: typeStr, name: nameStr, [payloadKey]: payload } as Proxy;
}

/** 从 toJS 后的订阅 YAML 值构造 Proxy 列表（对应 proxyListDoc.Proxy 解码）。 */
export function proxiesFromYamlValue(value: unknown): Proxy[] {
  if (value === null || value === undefined) return []; // proxies: null → nil
  if (!Array.isArray(value)) {
    throw new Error('cannot unmarshal into []proxy.Proxy');
  }
  return value.map((item) => proxyFromYamlValue(item));
}
