// 测试辅助：对应 Go test/parser/utils.go 的 validateResult。
// Go 用 reflect.DeepEqual（零值参与比较）；TS 版用“零值等价”深比较：
// undefined/null/""/false/0/[] 视为同一零值类别，与 Go 结构体零值语义对齐。

import type { Proxy } from '../../src/core/model/proxy/types';
import { ParseError, type ParseErrorType } from '../../src/core/parser/errors';

function isZero(v: unknown): boolean {
  return (
    v === undefined ||
    v === null ||
    v === '' ||
    v === false ||
    v === 0 ||
    (Array.isArray(v) && v.length === 0)
  );
}

function valuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (isZero(a) && isZero(b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, i) => valuesEqual(item, b[i]));
  }
  if (
    typeof a === 'object' && a !== null && typeof b === 'object' && b !== null &&
    !Array.isArray(a) && !Array.isArray(b)
  ) {
    const ao = a as Record<string, unknown>;
    const bo = b as Record<string, unknown>;
    const keys = new Set([...Object.keys(ao), ...Object.keys(bo)]);
    for (const k of keys) {
      if (!valuesEqual(ao[k], bo[k])) return false;
    }
    return true;
  }
  return false;
}

/** 对应 Go validateResult：深比较（零值等价）；失败时抛出带两侧 JSON 的错误。 */
export function assertProxyEqual(expected: Proxy, actual: Proxy): void {
  if (!valuesEqual(expected, actual)) {
    throw new Error(
      `Structure mismatch:\nexpected: ${JSON.stringify(expected, null, 2)}\ngot: ${JSON.stringify(actual, null, 2)}`,
    );
  }
}

/** 对应 Go errors.Is(err, parser.ErrXxx) 断言。 */
export function expectParseErrorType(type: ParseErrorType): (fn: () => unknown) => void {
  return (fn) => {
    try {
      fn();
    } catch (e) {
      if (e instanceof ParseError && e.type === type) {
        return;
      }
      throw new Error(`Expected ParseError of type ${type}, got: ${e instanceof Error ? e.message : String(e)}`);
    }
    throw new Error(`Expected ParseError of type ${type}, but no error was thrown`);
  };
}

/** 对应 Go “只要求有错误”的断言。 */
export function expectThrows(fn: () => unknown): void {
  try {
    fn();
  } catch {
    return;
  }
  throw new Error('Expected error but got none');
}
