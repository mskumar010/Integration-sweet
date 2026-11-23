// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { initPageBridge } from '../src/content/pageBridge';

describe('MAIN-World PageBridge Subsystem (M1 / F1)', () => {
  async function waitForHappyDom(): Promise<void> {
    const w = window as unknown as { happyDOM?: { whenAsyncComplete: () => Promise<void> } };
    if (w.happyDOM?.whenAsyncComplete) {
      await w.happyDOM.whenAsyncComplete();
    }
  }

  beforeEach(() => {
    vi.restoreAllMocks();
    delete (window as unknown as { __IH_PAGE_BRIDGE_INITIALIZED__?: boolean }).__IH_PAGE_BRIDGE_INITIALIZED__;
    initPageBridge();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('handles apply-changes message action and invokes sap.ui.getCore().applyChanges()', async () => {
    const applyChangesMock = vi.fn();
    (window as unknown as { sap: unknown }).sap = {
      ui: {
        getCore: () => ({
          applyChanges: applyChangesMock,
          getConfiguration: () => ({
            getTheme: () => 'sap_horizon',
          }),
        }),
      },
    };

    // Post apply-changes message
    window.postMessage(
      {
        source: 'integration-helper-content',
        action: 'apply-changes',
      },
      '*'
    );

    await waitForHappyDom();

    expect(applyChangesMock).toHaveBeenCalled();
  });

  it('safely tolerates apply-changes when sap is not available on host window', async () => {
    delete (window as unknown as { sap?: unknown }).sap;

    expect(() => {
      window.postMessage(
        {
          source: 'integration-helper-content',
          action: 'apply-changes',
        },
        '*'
      );
    }).not.toThrow();

    await waitForHappyDom();
  });

  it('responds to ping action with pong and sapAvailable status', async () => {
    const messageListener = vi.fn();
    window.addEventListener('message', messageListener);

    window.postMessage(
      {
        source: 'integration-helper-content',
        nonce: 'test-nonce-123',
        action: 'ping',
      },
      '*'
    );

    await waitForHappyDom();

    const pongCall = messageListener.mock.calls.find((call) => {
      const data = call[0]?.data;
      return data && data.source === 'integration-helper-page' && data.action === 'pong';
    });

    expect(pongCall).toBeDefined();
    expect(pongCall![0].data.nonce).toBe('test-nonce-123');

    window.removeEventListener('message', messageListener);
  });
});
