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

    // Register session nonce via initial ping handshake
    window.postMessage(
      {
        source: 'integration-helper-content',
        nonce: 'session-nonce-1',
        action: 'ping',
      },
      '*'
    );
    await waitForHappyDom();

    window.postMessage(
      {
        source: 'integration-helper-content',
        nonce: 'session-nonce-1',
        action: 'apply-changes',
      },
      '*'
    );

    await waitForHappyDom();

    expect(applyChangesMock).toHaveBeenCalledTimes(1);

    // Reject forged messages without matching nonce
    window.postMessage(
      {
        source: 'integration-helper-content',
        nonce: 'spoofed-nonce',
        action: 'apply-changes',
      },
      '*'
    );
    await waitForHappyDom();
    expect(applyChangesMock).toHaveBeenCalledTimes(1);
  });

  it('safely tolerates apply-changes when sap is not available on host window', async () => {
    delete (window as unknown as { sap?: unknown }).sap;

    expect(() => {
      window.postMessage(
        {
          source: 'integration-helper-content',
          nonce: 'session-nonce-1',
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
        nonce: 'session-nonce-1',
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
    expect(pongCall![0].data.nonce).toBe('session-nonce-1');

    window.removeEventListener('message', messageListener);
  });
});
