/**
 * Scoped logger with level filtering for IntegrationHelper.
 * In production mode, debug logs are suppressed by default.
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'silent';

const LEVEL_WEIGHTS: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
  silent: 4,
};

let currentLevel: LogLevel = 'warn';

export function setLogLevel(level: LogLevel): void {
  currentLevel = level;
}

export function getLogLevel(): LogLevel {
  return currentLevel;
}

function shouldLog(level: LogLevel): boolean {
  return LEVEL_WEIGHTS[level] >= LEVEL_WEIGHTS[currentLevel];
}

export const logger = {
  debug(...args: unknown[]): void {
    if (shouldLog('debug')) {
      console.debug('[IntegrationHelper:DEBUG]', ...args);
    }
  },
  info(...args: unknown[]): void {
    if (shouldLog('info')) {
      console.info('[IntegrationHelper:INFO]', ...args);
    }
  },
  warn(...args: unknown[]): void {
    if (shouldLog('warn')) {
      console.warn('[IntegrationHelper:WARN]', ...args);
    }
  },
  error(...args: unknown[]): void {
    if (shouldLog('error')) {
      console.error('[IntegrationHelper:ERROR]', ...args);
    }
  },
};
