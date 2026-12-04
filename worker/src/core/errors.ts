// 对应 Go 版 common/errors.go。错误文案是 API 契约的一部分（前端直接展示），
// 逐字移植；cause 链的底层文本（网络错误等）无法逐字复现，见迁移文档容差清单。

export type ErrorCode =
  | 'DIRECTORY_CREATION_FAILED'
  | 'DIRECTORY_ACCESS_FAILED'
  | 'FILE_NOT_FOUND'
  | 'FILE_READ_FAILED'
  | 'FILE_WRITE_FAILED'
  | 'FILE_CREATE_FAILED'
  | 'NETWORK_REQUEST_FAILED'
  | 'NETWORK_RESPONSE_FAILED'
  | 'TEMPLATE_LOAD_FAILED'
  | 'TEMPLATE_PARSE_FAILED'
  | 'CONFIG_INVALID'
  | 'SUBSCRIPTION_LOAD_FAILED'
  | 'SUBSCRIPTION_PARSE_FAILED'
  | 'REGEX_COMPILE_FAILED'
  | 'REGEX_INVALID'
  | 'DATABASE_CONNECTION_FAILED'
  | 'DATABASE_QUERY_FAILED'
  | 'RECORD_NOT_FOUND'
  | 'VALIDATION_FAILED'
  | 'INVALID_INPUT';

function causeText(cause: unknown): string {
  if (cause instanceof Error) return cause.message;
  return String(cause);
}

/** 对应 Go 版 CommonError：Error() 输出 `[CODE] message: cause` 或 `[CODE] message`。 */
export class CommonError extends Error {
  readonly code: ErrorCode;
  override readonly cause?: unknown;

  constructor(code: ErrorCode, message: string, cause?: unknown) {
    super(
      cause === undefined || cause === null
        ? `[${code}] ${message}`
        : `[${code}] ${message}: ${causeText(cause)}`,
    );
    this.name = 'CommonError';
    this.code = code;
    this.cause = cause;
  }
}

export function newError(code: ErrorCode, message: string, cause?: unknown): CommonError {
  return new CommonError(code, message, cause);
}

export function newSimpleError(code: ErrorCode, message: string): CommonError {
  return new CommonError(code, message);
}

// --- 便捷构造器（与 Go 版一一对应；TS 版未用到的保留以维持契约面） ---

export function newDirCreationError(dirPath: string, cause?: unknown): CommonError {
  return newError('DIRECTORY_CREATION_FAILED', `failed to create directory: ${dirPath}`, cause);
}

export function newDirAccessError(dirPath: string, cause?: unknown): CommonError {
  return newError('DIRECTORY_ACCESS_FAILED', `failed to access directory: ${dirPath}`, cause);
}

export function newFileNotFoundError(filePath: string): CommonError {
  return newSimpleError('FILE_NOT_FOUND', `file not found: ${filePath}`);
}

export function newFileReadError(filePath: string, cause?: unknown): CommonError {
  return newError('FILE_READ_FAILED', `failed to read file: ${filePath}`, cause);
}

export function newFileWriteError(filePath: string, cause?: unknown): CommonError {
  return newError('FILE_WRITE_FAILED', `failed to write file: ${filePath}`, cause);
}

export function newFileCreateError(filePath: string, cause?: unknown): CommonError {
  return newError('FILE_CREATE_FAILED', `failed to create file: ${filePath}`, cause);
}

export function newNetworkRequestError(url: string, cause?: unknown): CommonError {
  return newError('NETWORK_REQUEST_FAILED', `network request failed for URL: ${url}`, cause);
}

export function newNetworkResponseError(message: string, cause?: unknown): CommonError {
  return newError('NETWORK_RESPONSE_FAILED', message, cause);
}

export function newTemplateLoadError(template: string, cause?: unknown): CommonError {
  return newError('TEMPLATE_LOAD_FAILED', `failed to load template: ${template}`, cause);
}

export function newTemplateParseError(data: string, cause?: unknown): CommonError {
  return newError('TEMPLATE_PARSE_FAILED', `failed to parse template: ${data}`, cause);
}

export function newSubscriptionLoadError(url: string, cause?: unknown): CommonError {
  return newError('SUBSCRIPTION_LOAD_FAILED', `failed to load subscription: ${url}`, cause);
}

export function newSubscriptionParseError(data: string, cause?: unknown): CommonError {
  return newError('SUBSCRIPTION_PARSE_FAILED', `failed to parse subscription: ${data}`, cause);
}

export function newRegexCompileError(pattern: string, cause?: unknown): CommonError {
  return newError('REGEX_COMPILE_FAILED', `failed to compile regex pattern: ${pattern}`, cause);
}

export function newRegexInvalidError(paramName: string, cause?: unknown): CommonError {
  return newError('REGEX_INVALID', `invalid regex in parameter: ${paramName}`, cause);
}

export function newDatabaseConnectError(cause?: unknown): CommonError {
  return newError('DATABASE_CONNECTION_FAILED', 'failed to connect to database', cause);
}

export function newRecordNotFoundError(recordType: string, id: string): CommonError {
  return newSimpleError('RECORD_NOT_FOUND', `${recordType} not found: ${id}`);
}

export function newValidationError(field: string, message: string): CommonError {
  return newSimpleError('VALIDATION_FAILED', `validation failed for ${field}: ${message}`);
}

export function newInvalidInputError(paramName: string, value: string): CommonError {
  return newSimpleError('INVALID_INPUT', `invalid input for parameter ${paramName}: ${value}`);
}

export function isErrorCode(err: unknown, code: ErrorCode): boolean {
  return err instanceof CommonError && err.code === code;
}

export function getErrorCode(err: unknown): ErrorCode | undefined {
  return err instanceof CommonError ? err.code : undefined;
}
