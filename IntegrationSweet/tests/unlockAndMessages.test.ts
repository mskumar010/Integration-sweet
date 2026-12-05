import { afterEach, describe, expect, it, vi } from 'vitest';
import { CpiApiClient } from '../src/content/cpi/api';
import {
  checkMessageTraceAvailability,
  fetchMessageRunId,
  fetchRunStepsPaginated,
  getRunStepsFirstPageSize,
} from '../src/content/cpi/messages';
import { UnlockManager } from '../src/content/cpi/unlock';

const JSON_HEADERS = { 'Content-Type': 'application/json' };

describe('UnlockManager & Messages API Contracts', () => {
  afterEach(() => {
    CpiApiClient.clearCsrfCache();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('queries IntegrationDesigntimeLocks and releases lock by ResourceId', async () => {
    const calls: Array<{ url: string; method: string }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method || 'GET';
        calls.push({ url, method });

        if (url.includes('IntegrationDesigntimeLocks') && method === 'GET') {
          return new Response(
            JSON.stringify({
              d: {
                results: [
                  {
                    ResourceId: 'RES-999',
                    ArtifactId: 'Order_Flow',
                    CreatedBy: 'S000123',
                  },
                ],
              },
            }),
            { status: 200, headers: JSON_HEADERS }
          );
        }
        if (url.includes("IntegrationDesigntimeLocks(ResourceId='RES-999')") && method === 'DELETE') {
          return new Response(null, { status: 204 });
        }
        return new Response('', { status: 200, headers: { 'x-csrf-token': 'csrf-1' } });
      })
    );

    const lock = await UnlockManager.checkLock('Order_Flow');
    expect(lock.isLocked).toBe(true);
    expect(lock.resourceId).toBe('RES-999');

    const released = await UnlockManager.releaseLock('Order_Flow');
    expect(released).toBe(true);
    expect(calls.some((c) => c.method === 'DELETE' && c.url.includes("ResourceId='RES-999'"))).toBe(true);
  });

  it('selects Runs[0] when OverallState is ESCALATED or COMPLETED, otherwise Runs[1]', async () => {
    let runState = 'ESCALATED';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            d: {
              results: [
                { Id: 'RUN-PRIMARY', OverallState: runState },
                { Id: 'RUN-RETRY-PREV', OverallState: 'FAILED' },
              ],
            },
          }),
          { status: 200, headers: JSON_HEADERS }
        )
      )
    );

    expect(await fetchMessageRunId('GUID-1')).toBe('RUN-PRIMARY');
    runState = 'RETRY';
    expect(await fetchMessageRunId('GUID-1')).toBe('RUN-RETRY-PREV');
  });

  it('enforces 1.05h TRACE expiration check cleanly', async () => {
    const expiredTs = Date.now() - 2 * 60 * 60 * 1000;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            d: { LogLevel: 'TRACE', LogEnd: `/Date(${expiredTs})/` },
          }),
          { status: 200, headers: JSON_HEADERS }
        )
      )
    );

    const res = await checkMessageTraceAvailability('GUID-OLD');
    expect(res.available).toBe(false);
    expect(res.reason).toBe('EXPIRED');
  });

  it('paginates RunSteps beyond first page and returns StepStop != null steps', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('$skip=')) {
          return new Response(
            JSON.stringify({
              d: {
                results: [
                  { StepId: 'Step_2', ModelStepId: 'Step_2', StepStop: '/Date(1)/', ChildCount: 2 },
                  { StepId: 'Step_2#sub', ModelStepId: 'Step_2', StepStop: null, ChildCount: 3 },
                ],
              },
            }),
            { status: 200, headers: JSON_HEADERS }
          );
        }
        return new Response(
          JSON.stringify({
            d: {
              __count: '3',
              results: [{ StepId: 'Step_1', ModelStepId: 'Step_1', StepStop: '/Date(0)/', ChildCount: 1 }],
            },
          }),
          { status: 200, headers: JSON_HEADERS }
        );
      })
    );

    const morePages: number[] = [];
    const first = await fetchRunStepsPaginated(
      'RUN-X',
      {},
      {
        firstPageSize: 1,
        onMorePages: (exec) => {
          morePages.push(exec.length);
        },
      }
    );
    await new Promise((r) => setTimeout(r, 20));

    expect(first).toHaveLength(1);
    expect(morePages[0]).toBe(1);
  });

  it('respects cpi_top_mode and traceModifer first-page RunSteps sizing', async () => {
    const syncStore: Record<string, unknown> = {};
    const localStore: Record<string, unknown> = { cpi_top_mode: '0' };
    vi.stubGlobal('chrome', {
      runtime: { id: 'ext-1', lastError: null },
      storage: {
        sync: { get: vi.fn((_k, cb) => cb?.(syncStore)) },
        local: { get: vi.fn((_k, cb) => cb?.(localStore)) },
      },
    });

    expect(await getRunStepsFirstPageSize('Order_Flow')).toBe(1000);

    syncStore['traceModifer---isActive'] = true;
    localStore['traceModifer_Order_Flow'] = '75';
    expect(await getRunStepsFirstPageSize('Order_Flow')).toBe(75);
  });
});
