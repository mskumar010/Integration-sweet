/**
 * IntegrationHelper MAIN-World Bridge Script.
 * Runs in the host page JavaScript context ("world": "MAIN") to interface with
 * SAP UI5 runtime (sap.ui) and communicates with the isolated content script
 * via a secured window.postMessage bridge with origin and nonce verification.
 */

import type { BridgeMessage, ThemeInfo } from '../types/messages';

export function initPageBridge(): void {
  // Prevent double injection
  if ((window as unknown as { __IH_PAGE_BRIDGE_INITIALIZED__?: boolean }).__IH_PAGE_BRIDGE_INITIALIZED__) {
    return;
  }
  (window as unknown as { __IH_PAGE_BRIDGE_INITIALIZED__?: boolean }).__IH_PAGE_BRIDGE_INITIALIZED__ = true;

  function isSapAvailable(): boolean {
    const w = window as unknown as { sap?: { ui?: { getCore?: () => unknown } } };
    return typeof w.sap !== 'undefined' && typeof w.sap.ui !== 'undefined';
  }

  function detectTheme(): ThemeInfo {
    try {
      if (isSapAvailable()) {
        const w = window as unknown as {
          sap: {
            ui: {
              getCore: () => {
                getConfiguration: () => { getTheme: () => string };
              };
            };
          };
        };
        const theme = w.sap.ui.getCore().getConfiguration().getTheme();
        const isDark = theme.toLowerCase().includes('dark') || theme.toLowerCase().includes('hcb');
        return { isDark, themeName: theme };
      }
    } catch {
      // Fallback if sap.ui.getCore() is not yet initialized
    }

    // Heuristic fallback: check documentElement dark classes or data attributes
    const hasDarkClass =
      document.documentElement.classList.contains('sapUiTheme-sap_horizon_dark') ||
      document.body.classList.contains('sapUiTheme-sap_horizon_dark');

    return { isDark: hasDarkClass, themeName: 'fallback' };
  }

  window.addEventListener('message', (event: MessageEvent<BridgeMessage>) => {
    // Security check: Must originate from this window
    if (event.source !== window && event.source !== event.currentTarget) return;

    const msg = event.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.source !== 'integration-helper-content') return;
    if (!msg.action) return;

    switch (msg.action) {
      case 'ping': {
        const response: BridgeMessage = {
          source: 'integration-helper-page',
          nonce: msg.nonce || '',
          action: 'pong',
          payload: { sapAvailable: isSapAvailable() },
        };
        window.postMessage(response, '*');
        break;
      }
      case 'get-theme': {
        const themeInfo = detectTheme();
        const response: BridgeMessage<ThemeInfo> = {
          source: 'integration-helper-page',
          nonce: msg.nonce || '',
          action: 'theme-response',
          payload: themeInfo,
        };
        window.postMessage(response, '*');
        break;
      }
      case 'apply-changes': {
        try {
          const w = window as unknown as {
            sap?: {
              ui?: {
                getCore?: () => {
                  applyChanges?: () => void;
                };
              };
            };
          };
          if (typeof w.sap !== 'undefined' && w.sap.ui && w.sap.ui.getCore) {
            w.sap.ui.getCore()?.applyChanges?.();
          }
        } catch {
          // Gracefully ignore if UI5 runtime is not initialized
        }
        break;
      }
      default:
        break;
    }
  });
}

if (typeof window !== 'undefined') {
  initPageBridge();
}
