/**
 * Scoped logger with level filtering for Integration Sweet.
 * In production mode, debug logs are suppressed by default.
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'silent';

export interface BufferedLogEntry {
  timestamp: string;
  level: LogLevel;
  message: string;
}

const LEVEL_WEIGHTS: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
  silent: 4,
};

const MAX_LOG_BUFFER = 500;
let currentLevel: LogLevel = 'warn';
const logBuffer: BufferedLogEntry[] = [];

export function normalizeLogLevel(raw?: string | null): LogLevel {
  const lower = (raw || '').trim().toLowerCase();
  if (lower === 'debug') return 'debug';
  if (lower === 'info' || lower === 'log') return 'info';
  if (lower === 'warn' || lower === 'warning') return 'warn';
  if (lower === 'error') return 'error';
  if (lower === 'silent' || lower === 'off') return 'silent';
  return 'warn';
}

export function setLogLevel(level: LogLevel | string): void {
  currentLevel = normalizeLogLevel(level);
}

export function getLogLevel(): LogLevel {
  return currentLevel;
}

function shouldLog(level: LogLevel): boolean {
  return LEVEL_WEIGHTS[level] >= LEVEL_WEIGHTS[currentLevel];
}

function formatArg(arg: unknown): string {
  if (arg instanceof Error) {
    return `${arg.name}: ${arg.message}`;
  }
  if (typeof arg === 'string') return arg;
  try {
    return JSON.stringify(arg);
  } catch {
    return String(arg);
  }
}

function recordEntry(level: LogLevel, args: unknown[]): void {
  const entry: BufferedLogEntry = {
    timestamp: new Date().toISOString(),
    level,
    message: args.map(formatArg).join(' '),
  };
  logBuffer.push(entry);
  if (logBuffer.length > MAX_LOG_BUFFER) {
    logBuffer.splice(0, logBuffer.length - MAX_LOG_BUFFER);
  }
}

export function getBufferedLogs(): readonly BufferedLogEntry[] {
  return logBuffer;
}

export function clearLogBuffer(): void {
  logBuffer.length = 0;
}

export function formatBufferedLogs(): string {
  return logBuffer
    .map((e) => `${e.timestamp} [${e.level.toUpperCase()}] ${e.message}`)
    .join('\n');
}

export const logger = {
  debug(...args: unknown[]): void {
    if (shouldLog('debug')) {
      recordEntry('debug', args);
      console.debug('[IntegrationSweet:DEBUG]', ...args);
    }
  },
  info(...args: unknown[]): void {
    if (shouldLog('info')) {
      recordEntry('info', args);
      console.info('[IntegrationSweet:INFO]', ...args);
    }
  },
  warn(...args: unknown[]): void {
    if (shouldLog('warn')) {
      recordEntry('warn', args);
      console.warn('[IntegrationSweet:WARN]', ...args);
    }
  },
  error(...args: unknown[]): void {
    if (shouldLog('error')) {
      recordEntry('error', args);
      console.error('[IntegrationSweet:ERROR]', ...args);
    }
  },
};
