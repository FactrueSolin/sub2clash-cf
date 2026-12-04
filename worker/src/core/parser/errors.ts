// 对应 Go parser/errors.go + fmt.Errorf("%w: %s", ErrXxx, detail) 的错误形态。
// 测试通过 err.type 判定错误类别（等价于 Go 的 errors.Is）。

export type ParseErrorType =
  | 'invalid url prefix'
  | 'invalid struct'
  | 'invalid port number'
  | 'cannot parse query parameters'
  | 'invalid base64';

export const ERR_INVALID_PREFIX: ParseErrorType = 'invalid url prefix';
export const ERR_INVALID_STRUCT: ParseErrorType = 'invalid struct';
export const ERR_INVALID_PORT: ParseErrorType = 'invalid port number';
export const ERR_CANNOT_PARSE_PARAMS: ParseErrorType = 'cannot parse query parameters';
export const ERR_INVALID_BASE64: ParseErrorType = 'invalid base64';

export class ParseError extends Error {
  readonly type: ParseErrorType;

  constructor(type: ParseErrorType, detail?: string) {
    super(detail === undefined ? type : `${type}: ${detail}`);
    this.name = 'ParseError';
    this.type = type;
  }
}

/** 对应 Go fmt.Errorf("%w: %s", errType, msg) 的错误文案。 */
export function parseError(type: ParseErrorType, detail?: string): ParseError {
  return new ParseError(type, detail);
}
