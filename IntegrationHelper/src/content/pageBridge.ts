/**
 * Integration Sweet MAIN-World Bridge Script.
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

  let sessionNonce: string | null = null;
  let originalSapTheme: string | null = null;

  window.addEventListener('message', (event: MessageEvent<BridgeMessage>) => {
    // Security check: Must originate from same window and matching origin
    if (event.source !== window && event.source !== event.currentTarget) return;
    const expectedOrigin = window.location.origin;
    if (expectedOrigin && expectedOrigin !== 'null' && event.origin && event.origin !== expectedOrigin) {
      return;
    }

    const msg = event.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.source !== 'integration-helper-content') return;
    if (!msg.action || typeof msg.nonce !== 'string' || !msg.nonce) return;

    const targetOrigin = expectedOrigin && expectedOrigin !== 'null' ? expectedOrigin : '*';

    // Bind sessionNonce on initial ping handshake; reject mismatched nonces afterward
    if (msg.action === 'ping') {
      if (!sessionNonce) {
        sessionNonce = msg.nonce;
      } else if (msg.nonce !== sessionNonce) {
        return;
      }
      const response: BridgeMessage = {
        source: 'integration-helper-page',
        nonce: msg.nonce,
        action: 'pong',
        payload: { sapAvailable: isSapAvailable() },
      };
      window.postMessage(response, targetOrigin);
      return;
    }

    if (sessionNonce && msg.nonce !== sessionNonce) {
      return;
    }

    switch (msg.action) {
      case 'get-theme': {
        const themeInfo = detectTheme();
        const response: BridgeMessage<ThemeInfo> = {
          source: 'integration-helper-page',
          nonce: msg.nonce,
          action: 'theme-response',
          payload: themeInfo,
        };
        window.postMessage(response, targetOrigin);
        break;
      }
      case 'set-theme': {
        const reqPayload = (msg.payload as { isDark?: boolean; sapThemeName?: string } | undefined) || {};
        const wantDark = Boolean(reqPayload.isDark);
        try {
          const w = window as unknown as {
            sap?: {
              ui?: {
                getCore?: () => {
                  getConfiguration?: () => { getTheme?: () => string };
                  applyTheme?: (themeName: string) => void;
                };
              };
            };
          };
          const core = w.sap?.ui?.getCore?.();
          if (core?.applyTheme) {
            if (!originalSapTheme && core.getConfiguration) {
              const cur = core.getConfiguration().getTheme?.();
              if (cur) originalSapTheme = cur;
            }
            const nextSapTheme =
              reqPayload.sapThemeName ||
              (wantDark ? 'sap_horizon_dark' : originalSapTheme || 'sap_horizon');
            core.applyTheme(nextSapTheme);
          }
        } catch {
          // Gracefully fall back to CSS dark canvas tokens if applyTheme is unavailable
        }
        window.postMessage(
          {
            source: 'integration-helper-page',
            nonce: msg.nonce,
            action: 'theme-response',
            payload: detectTheme(),
          } satisfies BridgeMessage<ThemeInfo>,
          targetOrigin
        );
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
      case 'reset-galilei-clipboard': {
        let cleared = false;
        try {
          const w = window as unknown as {
            sap?: {
              galilei?: {
                ui?: {
                  editor?: {
                    util?: {
                      copyPaste?: { CopyPasteManager?: { _clipboardContent?: unknown } };
                    };
                  };
                };
              };
            };
          };
          const mgr = w.sap?.galilei?.ui?.editor?.util?.copyPaste?.CopyPasteManager;
          if (mgr) {
            mgr._clipboardContent = undefined;
            cleared = true;
          }
        } catch {
          // Gracefully ignore if Galilei editor is not loaded
        }
        window.postMessage(
          {
            source: 'integration-helper-page',
            nonce: msg.nonce,
            action: 'galilei-clipboard-reset',
            payload: { cleared },
          } satisfies BridgeMessage,
          targetOrigin
        );
        break;
      }
      case 'expand-properties-pane': {
        const reqPayload = (msg.payload as { heightPercent?: number } | undefined) || {};
        const heightPct = Math.max(15, Math.min(75, Number(reqPayload.heightPercent) || 38));
        let status: 'expanded' | 'already-open' | 'not-found' = 'not-found';
        try {
          const w = window as unknown as {
            sap?: {
              ui?: {
                getCore?: () => {
                  byId?: (id: string) => {
                    firePress?: () => void;
                    getContentAreas?: () => Array<{ setLayoutData?: (d: unknown) => void }>;
                  } | undefined;
                };
                layout?: { SplitterLayoutData?: new (cfg: { size: string }) => unknown };
              };
            };
          };
          const core = w.sap?.ui?.getCore?.();
          const restoreBtnEl = document.querySelector('[id$="--iflowSplitter-bar0-restore-btn"]');
          const minBtnImgEl = document.querySelector('[id$="iflowSplitter-bar0-min-btn-img"]');
          const splitterEl = document.querySelector('[id$="-iflowSplitter"]');

          if (restoreBtnEl && !minBtnImgEl && core?.byId) {
            core.byId(restoreBtnEl.id)?.firePress?.();
            status = 'expanded';
          } else if (splitterEl) {
            status = 'already-open';
          }

          if (splitterEl && core?.byId && w.sap?.ui?.layout?.SplitterLayoutData) {
            const splitter = core.byId(splitterEl.id);
            const areas = splitter?.getContentAreas?.();
            if (areas && areas.length >= 2) {
              const SplitterLayoutDataCtor = w.sap.ui.layout.SplitterLayoutData;
              areas[0]?.setLayoutData?.(new SplitterLayoutDataCtor({ size: `${100 - heightPct}%` }));
              areas[1]?.setLayoutData?.(new SplitterLayoutDataCtor({ size: `${heightPct}%` }));
              if (status === 'not-found') status = 'expanded';
            }
          }
        } catch {
          // Ignore UI5 splitter access errors
        }
        window.postMessage(
          {
            source: 'integration-helper-page',
            nonce: msg.nonce,
            action: 'properties-pane-expanded',
            payload: { status, heightPercent: heightPct },
          } satisfies BridgeMessage,
          targetOrigin
        );
        break;
      }
      case 'collapse-sap-nav': {
        let collapsed = false;
        try {
          const w = window as unknown as {
            sap?: {
              ui?: {
                getCore?: () => {
                  byId?: (id: string) => {
                    getProperty?: (name: string) => unknown;
                    firePress?: () => void;
                  } | undefined;
                };
              };
            };
          };
          const core = w.sap?.ui?.getCore?.();
          const navList = core?.byId?.('shell--navigationList');
          const sideToggle = core?.byId?.('container-app---app--sideNavigationToggleButton');
          if (navList?.getProperty?.('expanded')) {
            const btn = core?.byId?.('__button0');
            if (btn?.firePress) {
              btn.firePress();
              collapsed = true;
            }
          } else if (sideToggle?.getProperty?.('expanded') && sideToggle.firePress) {
            sideToggle.firePress();
            collapsed = true;
          }
        } catch {
          // Ignore if UI5 shell navigation controls are absent
        }
        window.postMessage(
          {
            source: 'integration-helper-page',
            nonce: msg.nonce,
            action: 'sap-nav-collapsed',
            payload: { collapsed },
          } satisfies BridgeMessage,
          targetOrigin
        );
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
