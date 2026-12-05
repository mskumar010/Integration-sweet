/**
 * Integration Sweet Content Script Entrypoint.
 * Orchestrates SPA navigation tracking, host customization, visit history,
 * pageBridge handshake, MVP plugins, inline BPMN tracing, and the right-side drawer.
 */

import { logger, normalizeLogLevel, setLogLevel } from '../common/logger';
import { addVisit, type VisitEntry } from '../common/visitHistory';
import {
  addRuntimeMessageListener,
  getExtensionUrl,
  isExtensionAlive,
  storageGet,
  storageSet,
} from '../platform/chromeAdapter';
import { registerBuiltinPlugins } from '../plugins/builtin';
import { pluginRegistry } from '../plugins/registry';
import type { BridgeMessage } from '../types/messages';
import { applyTabFavicon, applyThemeColorMeta, resolveHostDocumentTitle } from './cpi/branding';
import { EnvironmentStripe } from './cpi/environmentStripe';
import {
  DEFAULT_HOST_CUSTOMIZATION,
  getHostCustomization,
  getTenantContext,
  setSelectedRuntimeLocation,
} from './cpi/tenant';
import { TraceBadgeManager } from './cpi/traceBadges';
import { TraceManager } from './cpi/traceManager';
import { runAutoUiQuirks } from './cpi/uiQuirks';
import { drawer } from './ui/drawer';

let sessionNonce = '';
let lifecycleController: AbortController | null = null;
let heartbeatTimer: number | null = null;
let stopRuntimeListener: (() => void) | null = null;
let lastVisitedUrl = '';
let baseTitle = '';

function getSessionNonce(): string {
  if (!sessionNonce) {
    sessionNonce =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
  return sessionNonce;
}

function postToPageBridge(action: BridgeMessage['action'], payload?: unknown): void {
  const targetOrigin =
    window.location.origin && window.location.origin !== 'null' ? window.location.origin : '*';
  const msg: BridgeMessage = {
    source: 'integration-helper-content',
    nonce: getSessionNonce(),
    action,
    payload,
  };
  window.postMessage(msg, targetOrigin);
}

function applyHostDarkMode(enablePageDark: boolean, sapThemeName?: string): void {
  if (typeof document === 'undefined') return;
  if (enablePageDark) {
    document.documentElement.setAttribute('data-ih-page-dark', 'true');
    if (!document.getElementById('ih-dark-fonts')) {
      const darkFont = getExtensionUrl('fonts/DarkCpi.woff');
      const bpmnFont = getExtensionUrl('fonts/SAPBPMNRegular.woff');
      if (darkFont || bpmnFont) {
        const styleEl = document.createElement('style');
        styleEl.id = 'ih-dark-fonts';
        const rules: string[] = [];
        if (darkFont) {
          rules.push(`@font-face{font-family:"DarkCpi";src:url("${darkFont}") format("woff");font-display:swap;}`);
        }
        if (bpmnFont) {
          rules.push(`@font-face{font-family:"SAPBPMN";src:url("${bpmnFont}") format("woff");font-display:swap;}`);
        }
        styleEl.textContent = rules.join('\n');
        document.head?.appendChild(styleEl);
      }
    }
  } else {
    document.documentElement.removeAttribute('data-ih-page-dark');
    document.getElementById('ih-dark-fonts')?.remove();
  }
  postToPageBridge('set-theme', { isDark: enablePageDark, sapThemeName });
}

async function syncDarkModeFromStorage(overrideTheme?: 'light' | 'dark'): Promise<void> {
  const localPrefs = await storageGet<{
    ih_theme?: 'light' | 'dark';
    ih_site_dark_mode?: boolean;
    ih_sap_theme?: string;
  }>('local', [
    'ih_theme',
    'ih_site_dark_mode',
    'ih_sap_theme',
  ]).catch((): { ih_theme?: 'light' | 'dark'; ih_site_dark_mode?: boolean; ih_sap_theme?: string } => ({}));
  const activeTheme = overrideTheme || localPrefs.ih_theme || 'light';
  const siteDark = activeTheme === 'dark' && localPrefs.ih_site_dark_mode !== false;
  const sapThemeName =
    activeTheme === 'dark'
      ? siteDark
        ? 'sap_horizon_dark'
        : undefined
      : localPrefs.ih_sap_theme === 'sap_fiori_3'
        ? 'sap_fiori_3'
        : 'sap_horizon';
  applyHostDarkMode(siteDark, sapThemeName);
}

async function recordCurrentVisit(): Promise<void> {
  if (!isExtensionAlive()) return;
  const ctx = getTenantContext();
  const artifactName = ctx.activeArtifactId || ctx.activePackageId;
  if (!artifactName) return;

  const currentUrl = window.location.href;
  if (currentUrl === lastVisitedUrl) return;
  lastVisitedUrl = currentUrl;

  const storageKey = `visitedArtifacts_${ctx.host}`;
  try {
    const data = await storageGet<Record<string, VisitEntry[]>>('sync', [storageKey]);
    const updated = addVisit(data[storageKey], {
      name: artifactName,
      fullName: ctx.activeArtifactId && ctx.activePackageId ? `${ctx.activeArtifactId}` : undefined,
      type: ctx.activeRawArtifactType || ctx.activeArtifactType || 'Other',
      url: currentUrl,
    });
    await storageSet('sync', { [storageKey]: updated });
  } catch (err) {
    logger.debug('[IntegrationSweet] Failed to record visit history:', err);
  }
}

async function applyHostBranding(): Promise<void> {
  const ctx = getTenantContext();
  try {
    const cust = await getHostCustomization(ctx.host);
    if (!baseTitle) baseTitle = document.title || 'SAP Cloud Integration';

    setLogLevel(normalizeLogLevel(cust.loglevel));

    if (cust.title && cust.title !== DEFAULT_HOST_CUSTOMIZATION.title) {
      const nextTitle = resolveHostDocumentTitle(cust.title, {
        activeArtifactId: ctx.activeArtifactId,
        pathname: window.location.pathname,
        baseTitle,
      });
      if (document.title !== nextTitle) {
        document.title = nextTitle;
      }
    }

    if (cust.color && cust.color !== DEFAULT_HOST_CUSTOMIZATION.color) {
      EnvironmentStripe.setColor(cust.color);
      applyThemeColorMeta(cust.color);
    }

    applyTabFavicon(cust.icon || 'default');
  } catch (err) {
    logger.debug('[IntegrationSweet] applyHostBranding skipped:', err);
  }
}

async function handleRouteChange(): Promise<void> {
  if (!isExtensionAlive()) return;
  const ctx = getTenantContext();
  await drawer.updateTenantContext(ctx);
  await applyHostBranding();
  await pluginRegistry.runHeartbeats(ctx);

  if (ctx.activeArtifactId) {
    await TraceManager.syncStatusFromStorage(ctx.activeArtifactId, ctx.runtimeLocationId);
    await TraceManager.checkAndRefreshIfDue(
      ctx.activeArtifactId,
      ctx.urlExtension,
      ctx.runtimeLocationId
    );
  } else {
    TraceBadgeManager.hideInlineTrace();
  }

  window.setTimeout(() => void runAutoUiQuirks(ctx), 500);
  void recordCurrentVisit();
}

function installSpaRouter(signal: AbortSignal): void {
  let routeTimer: number | null = null;
  const scheduleRouteUpdate = () => {
    if (routeTimer !== null) clearTimeout(routeTimer);
    routeTimer = window.setTimeout(() => void handleRouteChange(), 250);
  };

  window.addEventListener('hashchange', scheduleRouteUpdate, { signal });
  window.addEventListener('popstate', scheduleRouteUpdate, { signal });

  const origPushState = history.pushState.bind(history);
  const origReplaceState = history.replaceState.bind(history);

  history.pushState = function (...args: Parameters<History['pushState']>) {
    origPushState(...args);
    scheduleRouteUpdate();
  };
  history.replaceState = function (...args: Parameters<History['replaceState']>) {
    origReplaceState(...args);
    scheduleRouteUpdate();
  };

  signal.addEventListener(
    'abort',
    () => {
      if (routeTimer !== null) clearTimeout(routeTimer);
      history.pushState = origPushState;
      history.replaceState = origReplaceState;
    },
    { once: true }
  );
}

export function initContentScript(): void {
  const win = window as unknown as { __IH_CONTENT_INITIALIZED__?: boolean };
  if (win.__IH_CONTENT_INITIALIZED__) return;
  win.__IH_CONTENT_INITIALIZED__ = true;

  lifecycleController = new AbortController();
  const { signal } = lifecycleController;

  registerBuiltinPlugins();
  EnvironmentStripe.inject();
  drawer.mount();

  TraceBadgeManager.init(() => {
    // Badge clicks directly open TraceModal inside TraceBadgeManager
  });

  // Load persisted runtime location preference & dark mode if set
  void storageGet<{ selectedRuntimeLocationId?: string }>('local', [
    'selectedRuntimeLocationId',
  ]).then((res) => {
    if (res.selectedRuntimeLocationId) {
      setSelectedRuntimeLocation(res.selectedRuntimeLocationId, false);
    }
  });
  void syncDarkModeFromStorage();

  // Handshake with MAIN-world bridge
  window.addEventListener(
    'message',
    (event: MessageEvent<BridgeMessage>) => {
      if (event.source !== window) return;
      const msg = event.data;
      if (!msg || msg.source !== 'integration-helper-page') return;
      if (msg.nonce !== getSessionNonce()) return;
      if (msg.action === 'pong') {
        postToPageBridge('get-theme');
      } else if (msg.action === 'theme-response') {
        const info = msg.payload as { isDark?: boolean } | undefined;
        if (info?.isDark) {
          void storageGet<{ ih_theme?: 'light' | 'dark' }>('local', ['ih_theme']).then((prefs) => {
            if (!prefs.ih_theme) {
              drawer.setTheme('dark');
            }
          });
        }
      } else if (msg.action === 'properties-pane-expanded') {
        const payload = msg.payload as { status?: string; heightPercent?: number } | undefined;
        if (payload?.status === 'expanded') {
          drawer.showToast(
            `Properties pane expanded (${payload.heightPercent || 38}% height).`,
            'UI Fix Applied',
            'success'
          );
        } else if (payload?.status === 'already-open') {
          drawer.showToast(
            `Properties pane sized to ${payload.heightPercent || 38}%.`,
            'UI Fix Applied',
            'info'
          );
        } else {
          drawer.showToast(
            'Open an Integration Flow editor with a Properties pane first.',
            'UI Fix',
            'warning'
          );
        }
      }
    },
    { signal }
  );
  postToPageBridge('ping');

  stopRuntimeListener = addRuntimeMessageListener((message, _sender, sendResponse) => {
    if (message.type === 'toggle-drawer') {
      drawer.toggleDrawer();
      sendResponse({ ok: true, expanded: drawer.isExpanded() });
      return false;
    }
    if (message.type === 'get-context') {
      sendResponse({ ok: true, context: getTenantContext() });
      return false;
    }
    if (message.type === 'refresh-messages') {
      drawer.refreshActiveTab();
      sendResponse({ ok: true });
      return false;
    }
    if (message.type === 'navigate-in-app') {
      const url = (message.payload as { url?: string } | undefined)?.url;
      if (url) drawer.navigateInApp(url);
      sendResponse({ ok: true });
      return false;
    }
    return false;
  });

  installSpaRouter(signal);
  void handleRouteChange();

  // Command Palette global hotkey (Cmd+K / Ctrl+K) and Galilei clipboard reset bridge
  document.addEventListener(
    'keydown',
    (e) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        void drawer.openCommandPalette();
      }
    },
    { signal }
  );
  document.addEventListener(
    'ih:reset-galilei-clipboard',
    () => {
      postToPageBridge('reset-galilei-clipboard');
    },
    { signal }
  );
  document.addEventListener(
    'ih:expand-properties-pane',
    (e) => {
      const detail = (e as CustomEvent<{ heightPercent?: number }>).detail;
      postToPageBridge('expand-properties-pane', detail);
    },
    { signal }
  );
  document.addEventListener(
    'ih:collapse-sap-nav',
    () => {
      postToPageBridge('collapse-sap-nav');
    },
    { signal }
  );
  document.addEventListener(
    'ih:layout-resized',
    () => {
      postToPageBridge('apply-changes');
    },
    { signal }
  );
  document.addEventListener(
    'ih:theme-changed',
    (e) => {
      const detail = (e as CustomEvent<{ theme?: 'light' | 'dark' }>).detail;
      void syncDarkModeFromStorage(detail?.theme);
    },
    { signal }
  );

  heartbeatTimer = window.setInterval(() => {
    if (!isExtensionAlive()) {
      destroyContentScript();
      return;
    }
    void pluginRegistry.runHeartbeats(getTenantContext());
  }, 15_000);

  window.addEventListener('pagehide', destroyContentScript, { once: true, signal });
}

export function destroyContentScript(): void {
  if (heartbeatTimer !== null) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
  stopRuntimeListener?.();
  stopRuntimeListener = null;
  lifecycleController?.abort();
  lifecycleController = null;

  document.documentElement.removeAttribute('data-ih-page-dark');
  document.getElementById('ih-dark-fonts')?.remove();
  TraceBadgeManager.destroy();
  TraceManager.stopKeepAlive();
  pluginRegistry.destroy();
  drawer.destroy();
  EnvironmentStripe.remove();

  const win = window as unknown as { __IH_CONTENT_INITIALIZED__?: boolean };
  win.__IH_CONTENT_INITIALIZED__ = false;
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  initContentScript();
}
