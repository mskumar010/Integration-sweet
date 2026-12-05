import { logger } from './logger';

export interface SafeRunResult<T> {
  success: boolean;
  data?: T;
  error?: Error;
}

/**
 * Checks whether the extension context is still valid.
 * When an extension is updated or reloaded, background/content script handles
 * may throw "Extension context invalidated".
 */
export function isExtensionAlive(): boolean {
  try {
    return typeof chrome !== 'undefined' && Boolean(chrome?.runtime?.id);
  } catch {
    return false;
  }
}

/**
 * Wraps an async feature call in an error boundary.
 * Prevents a single failing feature from breaking the host page or other features.
 */
export async function safeRun<T>(
  name: string,
  fn: () => Promise<T> | T
): Promise<SafeRunResult<T>> {
  if (!isExtensionAlive()) {
    const error = new Error(`Extension context invalidated for feature [${name}]`);
    logger.warn(`[safeRun] ${error.message}`);
    return { success: false, error };
  }

  try {
    const result = await fn();
    return { success: true, data: result };
  } catch (err: unknown) {
    const error = err instanceof Error ? err : new Error(String(err));
    logger.warn(`[safeRun] Error in feature "${name}":`, error.message);
    return { success: false, error };
  }
}
