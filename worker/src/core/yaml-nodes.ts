// eemeli/yaml 节点构造工具：对齐 Go yaml.v3 的输出行为。
//
// 关键对齐点（见 docs/refactor-cloudflare-workers.md §4.3.1）：
// - 输出选项 indent: 4（yaml.v3 默认）+ lineWidth: 0（yaml.v3 不折行）
// - 字符串引号策略：eemeli 对“解析为非 str”的字符串自动加引号（与 yaml.v3 一致），
//   但 yaml.v3 额外强制引号三类值（stringv 的 isOldBool / isBase60Float / timestamp），
//   eemeli（YAML 1.2 core）不会——本模块的 makeStringScalar/makeKeyScalar 补齐这个差异。
// - mapping 键的引号差异与值不同：键走 nodev 的 forceQuoting 路径（只比较 resolve 结果，
//   不检查 isOldBool/isBase60），所以键只需额外处理 timestamp。

import { Document, Pair, Scalar, YAMLMap, YAMLSeq, type Node } from 'yaml';

/** 输出选项：对齐 yaml.v3 Marshal 默认行为。 */
export const YAML_OUTPUT = { indent: 4, lineWidth: 0 } as const;

// --- Go stringv 的强制引号集合 ---

// yaml.v3 encode.go isOldBool：YAML 1.1 布尔写法强制加引号（保证 1.1 解析器也能读回字符串）。
const OLD_BOOLS = new Set([
  'y', 'Y', 'yes', 'Yes', 'YES',
  'n', 'N', 'no', 'No', 'NO',
  'on', 'On', 'ON', 'off', 'Off', 'OFF',
]);

// yaml.v3 encode.go isBase60Float：YAML 1.1 六十进制浮点写法强制加引号。
const BASE60_RE = /^[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+(?:\.[0-9_]*)?$/;

// yaml.v3 resolve.go parseTimestamp 的等价实现（允许时间戳被 resolve 为 !!timestamp，
// 从而在 stringv/nodev 路径都被强制引号）。格式子集：
//   2006-1-2 | RFC3339(T/t 分隔，秒+可选小数+必需时区) | 空格分隔（秒+可选小数，无时区）
const TS_DATE_RE = /^(\d{4})-(\d{1,2})-(\d{1,2})$/;
const TS_RFC3339_RE = /^(\d{4})-(\d{1,2})-(\d{1,2})[Tt](\d{1,2}):(\d{2}):(\d{2})(\.\d+)?([Z]|[+-]\d{2}:\d{2})$/;
const TS_SPACE_RE = /^(\d{4})-(\d{1,2})-(\d{1,2}) (\d{1,2}):(\d{2}):(\d{2})(\.\d+)?$/;

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function validDateParts(year: number, month: number, day: number): boolean {
  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

/** 镜像 Go yaml.v3 resolve 的 timestamp 判定（parseTimestamp）。 */
export function isGoTimestamp(s: string): boolean {
  if (!/^\d{4}-/.test(s)) return false;
  let m = TS_DATE_RE.exec(s);
  if (m) {
    return validDateParts(+m[1], +m[2], +m[3]);
  }
  m = TS_RFC3339_RE.exec(s);
  if (m) {
    return validDateParts(+m[1], +m[2], +m[3]) && +m[4] <= 23 && +m[5] <= 59 && +m[6] <= 59;
  }
  m = TS_SPACE_RE.exec(s);
  if (m) {
    return validDateParts(+m[1], +m[2], +m[3]) && +m[4] <= 23 && +m[5] <= 59 && +m[6] <= 59;
  }
  return false;
}

/**
 * 值路径的字符串标量（对应 stringv）：Go 会强制引号时设 QUOTE_DOUBLE。
 * 数值/布尔/null 形态字符串 eemeli 会自动引号，无需处理。
 */
export function makeStringScalar(s: string): Scalar<string> {
  const scalar = new Scalar(s);
  if (OLD_BOOLS.has(s) || BASE60_RE.test(s) || isGoTimestamp(s)) {
    (scalar as { type?: string }).type = 'QUOTE_DOUBLE';
  }
  return scalar;
}

/**
 * mapping 键的字符串标量（对应 setMappingValue 的 !!str 键 + nodev forceQuoting）：
 * 只有 resolve 为非 str 时才强制引号；timestamp 属于此类，old-bool/base60 不是。
 */
export function makeKeyScalar(key: string): Scalar<string> {
  const scalar = new Scalar(key);
  if (isGoTimestamp(key)) {
    (scalar as { type?: string }).type = 'QUOTE_DOUBLE';
  }
  return scalar;
}

export function makeNumberScalar(n: number): Scalar<number> {
  return new Scalar(n);
}

export function makeBoolScalar(b: boolean): Scalar<boolean> {
  return new Scalar(b);
}

export function makeNullScalar(): Scalar<null> {
  return new Scalar(null);
}

/** 构造 mapping 键值对。 */
export function makePair(key: string, value: Node): Pair {
  return new Pair(makeKeyScalar(key), value);
}

/** 空 mapping 节点（对应 Go &yaml.Node{Kind: MappingNode, Tag: "!!map"}）。 */
export function emptyMapping(): YAMLMap {
  return new YAMLMap();
}

/** 空 sequence 节点。 */
export function emptySequence(): YAMLSeq {
  return new YAMLSeq();
}

/**
 * Go yaml.v3 isZero 的等价判定（omitempty 用）：
 * ""/false/0/null/undefined/空数组/空对象/全零对象 → true。
 * 注意 struct 递归判零（yaml.v3 对嵌套 struct 同样生效，已从源码核实）。
 */
export function isZeroValue(v: unknown): boolean {
  if (v === undefined || v === null) return true;
  if (v === '' || v === false || v === 0) return true;
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === 'object') {
    return Object.values(v as Record<string, unknown>).every(isZeroValue);
  }
  return false;
}

/** 构造空文档（nodeList 输出用）。 */
export function emptyDocument(): Document {
  return new Document();
}
