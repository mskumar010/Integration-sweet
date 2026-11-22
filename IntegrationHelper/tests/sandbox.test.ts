import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { safeRun, isExtensionAlive } from '../src/common/sandbox';

describe('Sandbox & Safe Fault Boundary', () => {
  const originalChrome = globalThis.chrome;

  beforeEach(() => {
    // Mock healthy chrome extension environment
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        id: 'test-extension-id',
      },
    };
  });

  afterEach(() => {
    (globalThis as unknown as { chrome: unknown }).chrome = originalChrome;
    vi.restoreAllMocks();
  });

  it('reports extension is alive when chrome.runtime.id is present', () => {
    expect(isExtensionAlive()).toBe(true);
  });

  it('reports extension is dead when chrome.runtime is undefined', () => {
    (globalThis as unknown as { chrome: unknown }).chrome = {};
    expect(isExtensionAlive()).toBe(false);
  });

  it('reports extension is dead when chrome is undefined', () => {
    delete (globalThis as unknown as { chrome?: unknown }).chrome;
    expect(isExtensionAlive()).toBe(false);
  });

  it('safeRun returns success and data when fn succeeds', async () => {
    const result = await safeRun('test-feature', async () => {
      return 42;
    });

    expect(result.success).toBe(true);
    expect(result.data).toBe(42);
    expect(result.error).toBeUndefined();
  });

  it('safeRun catches thrown errors and does not propagate exception', async () => {
    const result = await safeRun('failing-feature', async () => {
      throw new Error('Boom in feature logic');
    });

    expect(result.success).toBe(false);
    expect(result.data).toBeUndefined();
    expect(result.error).toBeDefined();
    expect(result.error?.message).toBe('Boom in feature logic');
  });

  it('safeRun guards against invalidated extension context', async () => {
    // Simulate extension reload context invalidation
    delete (globalThis as unknown as { chrome?: unknown }).chrome;

    const fnSpy = vi.fn().mockResolvedValue('ok');
    const result = await safeRun('context-guarded-feature', fnSpy);

    expect(result.success).toBe(false);
    expect(result.error?.message).toContain('Extension context invalidated');
    expect(fnSpy).not.toHaveBeenCalled();
  });
});
