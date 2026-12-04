// 对应 Go logger/logger.go（zap + lumberjack）。Workers 上文件日志整体被
// Cloudflare 原生日志取代（console.* → Workers Logs / wrangler tail），
// 这里只保留 log_level 过滤（debug/info/warn/error）。

const LEVELS: Record<string, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
};

export interface Logger {
  debug(message: string, fields?: Record<string, unknown>): void;
  info(message: string, fields?: Record<string, unknown>): void;
  warn(message: string, fields?: Record<string, unknown>): void;
  error(message: string, fields?: Record<string, unknown>): void;
}

/** 对应 Go getZapLogLevel：未知级别回退 info。 */
export function createLogger(logLevel: string): Logger {
  const threshold = LEVELS[String(logLevel).toLowerCase()] ?? LEVELS.info;

  const make = (level: string, consoleFn: (...args: unknown[]) => void) => {
    return (message: string, fields?: Record<string, unknown>): void => {
      if (LEVELS[level] < threshold) return;
      if (fields !== undefined && Object.keys(fields).length > 0) {
        consoleFn(message, fields);
      } else {
        consoleFn(message);
      }
    };
  };

  return {
    debug: make('debug', console.debug),
    info: make('info', console.log),
    warn: make('warn', console.warn),
    error: make('error', console.error),
  };
}
