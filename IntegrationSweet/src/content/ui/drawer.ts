/**
 * Integration Sweet Drawer Shell (Shadow DOM encapsulated).
 * Right-side docked rail (44px) & expandable panel (380px) anchored below SAP Shell header.
 * Zero global body margin overrides; orchestrates modular tab views, Jump popover,
 * Keystore alert badge, Failed Messages badge, and native CPI-Helper plugin UI hosts.
 */

import {
  buildArtifactJumpTargets,
  CPIH_FAILED_MESSAGES_PATH,
  CPIH_JUMP_TARGETS,
  type JumpTarget,
} from '../../common/jumpTargets';
import { logger } from '../../common/logger';
import { navigationManager, performSpaNavigation } from '../../common/navigation';
import { pluginRegistry } from '../../plugins/registry';
import { storageGet, storageSet } from '../../platform/chromeAdapter';
import {
  loadCommandPaletteModule,
  loadConverterModalModule,
  loadCredentialsModalModule,
  loadDataStoresModalModule,
  loadDeepSearchModalModule,
  loadKeystoreViewModule,
  loadMessageLogsModalModule,
  loadSnippetsModalModule,
} from '../../platform/lazyChunks';
import { KeystoreMonitor } from '../cpi/keystoreMonitor';
import { fetchFailedMessagesCount } from '../cpi/messages';
import { getTenantContext, type TenantContext } from '../cpi/tenant';
import { TraceManager } from '../cpi/traceManager';
import { clearAndAppend, createSvgIcon, el } from './dom';
import type { KeystoreView } from './keystoreView';
import { attachShadowStylesheet } from './shadowStyles';
import { FixesTab } from './tabs/fixesTab';
import { InfoTab } from './tabs/infoTab';
import { MessagesTab } from './tabs/messagesTab';
import { RecentTab } from './tabs/recentTab';
import { RuntimeTab } from './tabs/runtimeTab';
import { SettingsTab } from './tabs/settingsTab';
import type { DrawerTabContext, DrawerTabId } from './tabs/types';

export interface DrawerController {
  mount: () => void;
  destroy: () => void;
  toggleDrawer: () => void;
  setExpanded: (expanded: boolean) => void;
  switchTab: (tab: DrawerTabId) => void;
  setTheme: (theme: 'light' | 'dark') => void;
  updateTenantContext: (ctx?: TenantContext) => Promise<void>;
  refreshActiveTab: () => void;
  isExpanded: () => boolean;
}

export class IntegrationDrawer implements DrawerController {
  private hostEl: HTMLDivElement | null = null;
  private shadow: ShadowRoot | null = null;
  private rootEl: HTMLDivElement | null = null;
  private contentEl: HTMLDivElement | null = null;
  private headerTitleEl: HTMLElement | null = null;
  private headerSubEl: HTMLElement | null = null;
  private headerEnvBadgeEl: HTMLElement | null = null;
  private flowActionsBarEl: HTMLElement | null = null;
  private jumpMenuEl: HTMLElement | null = null;
  private toastStackEl: HTMLElement | null = null;
  private collapseBtn: HTMLButtonElement | null = null;
  private dockToggleBtn: HTMLButtonElement | null = null;
  private themeBtn: HTMLButtonElement | null = null;
  private failedBadgeEl: HTMLElement | null = null;
  private keystoreAlertEl: HTMLElement | null = null;
  private railEnvDotEl: HTMLElement | null = null;
  private railTraceBtn: HTMLButtonElement | null = null;
  private railTraceDotEl: HTMLElement | null = null;
  private flowTraceBtn: HTMLButtonElement | null = null;
  private tabButtons = new Map<DrawerTabId, HTMLButtonElement>();

  private activeTab: DrawerTabId = 'messages';
  private expanded = false;
  private layoutMode: 'dock' | 'overlay' = 'dock';
  private jumpMenuOpen = false;
  private theme: 'light' | 'dark' = 'light';
  private tenantCtx: TenantContext = getTenantContext();
  private failedCount: number | null = null;
  private readonly lifecycleAbort = new AbortController();

  private messagesTab: MessagesTab;
  private infoTab: InfoTab;
  private runtimeTab: RuntimeTab;
  private recentTab: RecentTab;
  private fixesTab: FixesTab;
  private settingsTab: SettingsTab;
  private resizeNotifyTimer: number | null = null;
  private keystoreView: KeystoreView | null = null;
  private tabPanels = new Map<DrawerTabId, HTMLDivElement>();
  private activePluginModal: HTMLElement | null = null;
  private badgePollTimer: number | null = null;
  private searchTabRenderer: ((target: HTMLElement) => void) | null = null;

  constructor() {
    const tabHostCtx: DrawerTabContext = {
      getTenantContext: () => this.tenantCtx,
      getTheme: () => this.theme,
      setTheme: (t) => this.setTheme(t),
      navigateInApp: (url, event) => this.navigateInApp(url, event),
      showToast: (msg, title, type) => this.showToast(msg, title, type),
      showPopup: (content, title, opts) => this.showPluginPopup(content, title, opts),
      onRuntimeChanged: async () => {
        this.tenantCtx = getTenantContext();
        this.renderHeaderContext();
        this.messagesTab.refresh(true);
        await this.infoTab.refresh();
      },
      onThemeChanged: (t) => this.setTheme(t),
      onPluginsChanged: async () => {
        await pluginRegistry.runHeartbeats(this.tenantCtx);
        if (this.activeTab === 'info') await this.infoTab.refresh();
      },
    };

    this.messagesTab = new MessagesTab(tabHostCtx);
    this.infoTab = new InfoTab(tabHostCtx);
    this.runtimeTab = new RuntimeTab(tabHostCtx);
    this.recentTab = new RecentTab(tabHostCtx);
    this.fixesTab = new FixesTab(tabHostCtx);
    this.settingsTab = new SettingsTab(tabHostCtx);
  }

  public mount(): void {
    if (this.hostEl) return;

    this.hostEl = document.createElement('div');
    this.hostEl.id = 'ih-drawer-host';
    this.hostEl.setAttribute('data-theme', this.theme);
    this.shadow = this.hostEl.attachShadow({ mode: 'open' });
    attachShadowStylesheet(this.shadow, 'drawer.css');

    this.buildDom();
    document.body.appendChild(this.hostEl);

    pluginRegistry.setUiHosts({
      popup: (content, title, opts) => this.showPluginPopup(content, title, opts),
      toast: (msg, title, type) => this.showToast(msg, title, type),
    });

    this.updateTopAnchor();
    window.addEventListener('resize', () => this.updateTopAnchor(), {
      signal: this.lifecycleAbort.signal,
    });
    document.addEventListener(
      'click',
      (e) => {
        if (this.jumpMenuOpen && this.hostEl && !e.composedPath().includes(this.hostEl)) {
          this.toggleJumpMenu(false);
        }
      },
      { signal: this.lifecycleAbort.signal }
    );
    document.addEventListener(
      'ih:trace-status-changed',
      () => this.syncTraceButtonsUi(),
      { signal: this.lifecycleAbort.signal }
    );

    void this.restorePreferencesAndBadges();
    this.syncLayoutReserve(false);
    this.switchTab(this.activeTab);
    this.renderHeaderContext();
  }

  private updateTopAnchor(): void {
    if (!this.hostEl) return;
    const shellHeader = document.getElementById('shell--toolHeader');
    const rect = shellHeader?.getBoundingClientRect();
    const topPx = rect && rect.height > 0 && rect.bottom > 0 ? Math.min(80, Math.round(rect.bottom)) : 0;
    this.hostEl.style.setProperty('--ih-drawer-top', `${topPx}px`);
  }

  private buildDom(): void {
    if (!this.shadow) return;

    this.railEnvDotEl = el('span', {
      id: 'ih-rail-env-dot',
      className: `ih-rail-dot-active`,
      title: `Environment: ${this.tenantCtx.environmentTier}`,
      style: `background: ${this.tenantCtx.environmentColor};`,
    });

    this.collapseBtn = el(
      'button',
      {
        type: 'button',
        className: 'ih-rail-btn',
        title: 'Expand / Collapse Integration Sweet Drawer',
        'aria-label': 'Toggle Drawer',
      },
      createSvgIcon('expand', 17),
      this.railEnvDotEl
    ) as HTMLButtonElement;
    this.collapseBtn.addEventListener('click', () => this.toggleDrawer());

    const makeRailTab = (tab: DrawerTabId, icon: string, label: string): HTMLButtonElement => {
      const btn = el(
        'button',
        {
          id: `ih-tab-btn-${tab}`,
          type: 'button',
          className: 'ih-rail-btn',
          title: label,
          'aria-label': label,
          'data-tab': tab,
        },
        createSvgIcon(icon, 17)
      ) as HTMLButtonElement;
      if (tab === 'keystore') {
        this.keystoreAlertEl = el('span', { className: 'ih-rail-dot-alert ih-hidden' });
        btn.appendChild(this.keystoreAlertEl);
      }
      btn.addEventListener('click', () => {
        if (!this.expanded) this.setExpanded(true);
        this.switchTab(tab);
      });
      this.tabButtons.set(tab, btn);
      return btn;
    };

    this.failedBadgeEl = el('span', { className: 'ih-rail-badge ih-hidden', textContent: '0' });
    const jumpBtn = el(
      'button',
      {
        type: 'button',
        className: 'ih-rail-btn',
        title: 'Quick Jump Menu, Utilities & Failed Messages',
        'aria-label': 'Quick Jump',
      },
      createSvgIcon('jump', 17),
      this.failedBadgeEl
    );
    jumpBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleJumpMenu();
    });

    const converterQuickBtn = el(
      'button',
      {
        id: 'ih-rail-converter-btn',
        type: 'button',
        className: 'ih-rail-btn',
        title: 'XML <-> JSON Split Converter',
        'aria-label': 'Open XML <-> JSON Converter',
      },
      createSvgIcon('codeArrows', 17)
    );
    converterQuickBtn.addEventListener('click', () => void this.openConverterModal());

    this.railTraceDotEl = el('span', { className: 'ih-rail-dot-active ih-hidden' });
    this.railTraceBtn = el(
      'button',
      {
        id: 'ih-rail-trace-btn',
        type: 'button',
        className: 'ih-rail-btn',
        title: 'Turn TRACE ON / OFF for current Integration Flow',
        'aria-label': 'Toggle TRACE',
      },
      createSvgIcon('trace', 17),
      this.railTraceDotEl
    ) as HTMLButtonElement;
    this.railTraceBtn.addEventListener('click', () => void this.toggleArtifactTrace());

    this.themeBtn = el(
      'button',
      {
        type: 'button',
        className: 'ih-rail-btn',
        title: 'Toggle Light / Dark Drawer Theme',
        'aria-label': 'Toggle Theme',
      },
      createSvgIcon(this.theme === 'dark' ? 'sun' : 'moon', 17)
    ) as HTMLButtonElement;
    this.themeBtn.addEventListener('click', async () => {
      const next = this.theme === 'dark' ? 'light' : 'dark';
      const nextSapTheme = next === 'dark' ? 'sap_horizon_dark' : 'sap_horizon';
      this.setTheme(next);
      await storageSet('local', { ih_theme: next, ih_sap_theme: nextSapTheme });
      if (this.expanded && this.activeTab === 'settings') {
        void this.settingsTab.renderAsync();
      }
    });

    const rail = el(
      'div',
      { className: 'ih-drawer-rail' },
      this.collapseBtn,
      this.railTraceBtn,
      el('div', { className: 'ih-rail-divider' }),
      makeRailTab('messages', 'messages', 'Messages & Trace'),
      makeRailTab('info', 'info', 'Artifact Info & Actions'),
      makeRailTab('recent', 'recent', 'Recently Visited & Favorites'),
      makeRailTab('keystore', 'key', 'Keystore Certificates'),
      makeRailTab('runtime', 'runtime', 'Runtime Locations'),
      el('div', { className: 'ih-rail-divider' }),
      jumpBtn,
      makeRailTab('search', 'search', 'Command Palette & Search'),
      converterQuickBtn,
      el(
        'div',
        { className: 'ih-rail-footer' },
        makeRailTab('fixes', 'wrenchPlus', 'iSuite UI Fixes'),
        this.themeBtn,
        makeRailTab('settings', 'settings', 'Settings & Host Branding')
      )
    );

    // Header
    this.headerTitleEl = el('div', { id: 'ih-panel-title', className: 'ih-drawer-title', textContent: 'Integration Sweet' });
    this.headerSubEl = el('div', { className: 'ih-drawer-subtitle', textContent: '' });
    this.headerEnvBadgeEl = el('span', { id: 'ih-env-header-badge', className: 'ih-env-badge ih-env-badge--UNKNOWN', textContent: 'UNKNOWN' });

    this.dockToggleBtn = el(
      'button',
      {
        id: 'ih-dock-mode-btn',
        type: 'button',
        className: 'ih-icon-btn ih-icon-btn-active',
        title: 'Docked side-by-side (pushes page so nothing is hidden) — click for Overlay mode',
        'aria-label': 'Toggle Dock or Overlay Mode',
        textContent: 'Dock',
      }
    ) as HTMLButtonElement;
    this.dockToggleBtn.style.width = 'auto';
    this.dockToggleBtn.style.padding = '0 6px';
    this.dockToggleBtn.style.fontSize = '10.5px';
    this.dockToggleBtn.style.fontWeight = '700';
    this.dockToggleBtn.addEventListener('click', () => {
      const next = this.layoutMode === 'dock' ? 'overlay' : 'dock';
      void this.setLayoutMode(next);
    });

    const closePanelBtn = el(
      'button',
      {
        type: 'button',
        className: 'ih-icon-btn',
        title: 'Collapse Drawer',
        'aria-label': 'Collapse Drawer',
      },
      createSvgIcon('collapse', 15)
    );
    closePanelBtn.addEventListener('click', () => this.setExpanded(false));

    const header = el(
      'div',
      { className: 'ih-drawer-header' },
      el('div', { className: 'ih-drawer-title-group' }, this.headerTitleEl, this.headerSubEl, this.headerEnvBadgeEl),
      el('div', { className: 'ih-drawer-actions' }, this.dockToggleBtn, closePanelBtn)
    );

    this.flowActionsBarEl = el('div', { className: 'ih-flow-actions-bar ih-hidden' });
    this.contentEl = el('div', { id: 'ih-drawer-content', className: 'ih-drawer-content' });
    this.jumpMenuEl = el('div', { className: 'ih-jump-menu ih-hidden' });
    this.toastStackEl = el('div', { className: 'ih-toast-stack' });

    const body = el('div', { className: 'ih-drawer-body' }, header, this.flowActionsBarEl, this.contentEl);

    this.rootEl = el(
      'div',
      { className: 'ih-drawer-root ih-drawer-collapsed' },
      rail,
      body,
      this.jumpMenuEl
    ) as HTMLDivElement;

    this.shadow.appendChild(this.rootEl);
    this.shadow.appendChild(this.toastStackEl);
  }

  private async restorePreferencesAndBadges(): Promise<void> {
    const [localPrefs, syncPrefs] = await Promise.all([
      storageGet<{ ih_theme?: 'light' | 'dark'; ih_layout_mode?: 'dock' | 'overlay' }>('local', [
        'ih_theme',
        'ih_layout_mode',
      ]),
      storageGet<{ openMessageSidebarOnStartup?: boolean; failedMessagesBadge?: boolean }>('sync', [
        'openMessageSidebarOnStartup',
        'failedMessagesBadge',
      ]),
    ]);

    if (localPrefs.ih_theme === 'dark' || localPrefs.ih_theme === 'light') {
      this.setTheme(localPrefs.ih_theme);
    }

    if (localPrefs.ih_layout_mode === 'overlay' || localPrefs.ih_layout_mode === 'dock') {
      this.layoutMode = localPrefs.ih_layout_mode;
      this.updateDockButtonUi();
      this.syncLayoutReserve(false);
    }

    if (this.lifecycleAbort.signal.aborted) return;

    if (syncPrefs.openMessageSidebarOnStartup !== false && this.tenantCtx.activeArtifactId) {
      this.setExpanded(true);
    }

    if (syncPrefs.failedMessagesBadge !== false) {
      void this.pollStatusBadges();
      this.badgePollTimer = window.setInterval(() => void this.pollStatusBadges(), 60_000);
    }
  }

  private async pollStatusBadges(): Promise<void> {
    if (this.lifecycleAbort.signal.aborted) return;
    try {
      const [failedCount, ksSummary] = await Promise.all([
        fetchFailedMessagesCount(
          this.tenantCtx.urlExtension,
          undefined,
          this.lifecycleAbort.signal
        ).catch(() => null),
        KeystoreMonitor.fetchSummary(
          false,
          this.tenantCtx.urlExtension,
          this.lifecycleAbort.signal
        ).catch(() => null),
      ]);

      this.failedCount = failedCount;
      if (this.failedBadgeEl) {
        if (failedCount && failedCount > 0) {
          this.failedBadgeEl.textContent = failedCount > 99 ? '99+' : String(failedCount);
          this.failedBadgeEl.classList.remove('ih-hidden');
        } else {
          this.failedBadgeEl.classList.add('ih-hidden');
        }
      }

      if (this.keystoreAlertEl && ksSummary) {
        const hasAlerts = ksSummary.expiredCount + ksSummary.criticalCount > 0;
        this.keystoreAlertEl.classList.toggle('ih-hidden', !hasAlerts);
        if (hasAlerts) {
          this.keystoreAlertEl.title = `Keystore Alert: ${ksSummary.expiredCount} expired, ${ksSummary.criticalCount} expiring soon`;
        } else {
          this.keystoreAlertEl.removeAttribute('title');
        }
      }
    } catch (err) {
      logger.debug('[IntegrationDrawer] badge poll skipped:', err);
    }
  }

  public getShadowRoot(): ShadowRoot | null {
    return this.shadow;
  }

  public async checkKeystoreAlert(): Promise<void> {
    await this.pollStatusBadges();
  }

  public isExpanded(): boolean {
    return this.expanded;
  }

  public toggleDrawer(): void {
    this.setExpanded(!this.expanded);
  }

  public getLayoutMode(): 'dock' | 'overlay' {
    return this.layoutMode;
  }

  public async setLayoutMode(mode: 'dock' | 'overlay'): Promise<void> {
    this.layoutMode = mode;
    this.updateDockButtonUi();
    this.syncLayoutReserve(true);
    await storageSet('local', { ih_layout_mode: mode });
  }

  private updateDockButtonUi(): void {
    if (!this.dockToggleBtn) return;
    const docked = this.layoutMode === 'dock';
    this.dockToggleBtn.textContent = docked ? 'Dock' : 'Float';
    this.dockToggleBtn.classList.toggle('ih-icon-btn-active', docked);
    this.dockToggleBtn.title = docked
      ? 'Docked side-by-side (nothing hidden behind drawer) — click for Overlay mode'
      : 'Floating overlay mode — click to Dock side-by-side';
  }

  private syncLayoutReserve(notifyResize = true): void {
    const docEl = document.documentElement;
    if (this.layoutMode === 'dock') {
      const widthPx = this.expanded ? '380' : '44';
      docEl.setAttribute('data-ih-dock-width', widthPx);
      docEl.style.setProperty('--ih-dock-width', `${widthPx}px`);
    } else {
      docEl.removeAttribute('data-ih-dock-width');
      docEl.style.removeProperty('--ih-dock-width');
    }

    if (!notifyResize) return;
    if (this.resizeNotifyTimer !== null) clearTimeout(this.resizeNotifyTimer);
    this.resizeNotifyTimer = window.setTimeout(() => {
      window.dispatchEvent(new Event('resize'));
      document.dispatchEvent(new CustomEvent('ih:layout-resized'));
    }, 240);
  }

  public setExpanded(nextExpanded: boolean): void {
    this.expanded = nextExpanded;
    if (this.rootEl) {
      this.rootEl.classList.toggle('ih-drawer-collapsed', !nextExpanded);
    }
    if (this.collapseBtn) {
      clearAndAppend(
        this.collapseBtn,
        createSvgIcon(nextExpanded ? 'collapse' : 'expand', 17),
        this.railEnvDotEl
      );
    }
    this.syncLayoutReserve(true);
    if (!nextExpanded) {
      this.toggleJumpMenu(false);
      this.messagesTab.onHide();
    } else {
      this.mountCurrentTab();
    }
  }

  public switchTab(tab: DrawerTabId): void {
    if (this.activeTab === 'messages' && tab !== 'messages') {
      this.messagesTab.onHide();
    }
    this.activeTab = tab;

    for (const [id, btn] of this.tabButtons.entries()) {
      btn.classList.toggle('ih-rail-btn-active', id === tab);
    }
    if (this.expanded) {
      this.mountCurrentTab();
    }
  }

  private mountCurrentTab(): void {
    if (!this.contentEl) return;

    let panel = this.tabPanels.get(this.activeTab);
    if (!panel) {
      panel = document.createElement('div');
      panel.setAttribute('data-tab-panel', this.activeTab);
      this.tabPanels.set(this.activeTab, panel);
    }
    this.contentEl.replaceChildren(panel);

    switch (this.activeTab) {
      case 'messages':
        this.messagesTab.mount(panel);
        break;
      case 'info':
        this.infoTab.mount(panel);
        break;
      case 'runtime':
        this.runtimeTab.mount(panel);
        break;
      case 'recent':
        this.recentTab.mount(panel);
        break;
      case 'keystore':
        void (async () => {
          if (!this.keystoreView) {
            const mod = await loadKeystoreViewModule();
            this.keystoreView = new mod.KeystoreView();
          }
          await this.keystoreView.mount(panel);
        })();
        break;
      case 'search':
        if (this.searchTabRenderer) {
          this.searchTabRenderer(panel);
        } else if (panel.childElementCount === 0) {
          void loadCommandPaletteModule().then(({ CommandPalette }) => {
            CommandPalette.mountIntoContainer(panel, {
              navigateInApp: (url) => this.navigateInApp(url),
              showToast: (msg, title, type) => this.showToast(msg, title, type),
              openSnippets: () => void this.openSnippets(),
              theme: this.theme,
            });
          });
        }
        break;
      case 'fixes':
        this.fixesTab.mount(panel);
        break;
      case 'settings':
        this.settingsTab.mount(panel);
        break;
    }
  }

  public setTheme(theme: 'light' | 'dark'): void {
    this.theme = theme;
    this.hostEl?.setAttribute('data-theme', theme);
    if (typeof document !== 'undefined') {
      document.querySelectorAll<HTMLElement>('[id^="ih-"][data-theme]').forEach((node) => {
        node.setAttribute('data-theme', theme);
      });
    }
    if (this.themeBtn) {
      clearAndAppend(this.themeBtn, createSvgIcon(theme === 'dark' ? 'sun' : 'moon', 17));
    }
    if (typeof document !== 'undefined') {
      document.dispatchEvent(new CustomEvent('ih:theme-changed', { detail: { theme } }));
    }
  }

  public async openCommandPalette(): Promise<void> {
    const { CommandPalette } = await loadCommandPaletteModule();
    if (CommandPalette.isModalOpen()) {
      CommandPalette.closeModal();
      return;
    }
    CommandPalette.openModal({
      navigateInApp: (url) => this.navigateInApp(url),
      showToast: (msg, title, type) => this.showToast(msg, title, type),
      openSnippets: () => void this.openSnippets(),
      theme: this.theme,
    });
  }

  public async openSnippets(): Promise<void> {
    const { SnippetsModal } = await loadSnippetsModalModule();
    SnippetsModal.open({
      theme: this.theme,
      showToast: (msg, title, type) => this.showToast(msg, title, type),
      onResetGalileiClipboard: () => {
        document.dispatchEvent(new CustomEvent('ih:reset-galilei-clipboard'));
      },
    });
  }

  public async openDataStores(): Promise<void> {
    const { DataStoresModal } = await loadDataStoresModalModule();
    DataStoresModal.open({
      urlExtension: this.tenantCtx.urlExtension,
      theme: this.theme,
    });
  }

  public async openDeepSearch(): Promise<void> {
    const { DeepSearchModal } = await loadDeepSearchModalModule();
    DeepSearchModal.open({
      urlExtension: this.tenantCtx.urlExtension,
      packageId: this.tenantCtx.activePackageId,
      theme: this.theme,
      navigateInApp: (url) => this.navigateInApp(url),
    });
  }

  public async openCredentialsModal(): Promise<void> {
    const { CredentialsModal } = await loadCredentialsModalModule();
    CredentialsModal.open({
      urlExtension: this.tenantCtx.urlExtension,
      theme: this.theme,
      showToast: (msg, title, type) => this.showToast(msg, title, type),
    });
  }

  public async openConverterModal(): Promise<void> {
    const { ConverterModal } = await loadConverterModalModule();
    ConverterModal.open({
      theme: this.theme,
    });
  }

  public registerSearchRenderer(renderer: ((target: HTMLElement) => void) | null): void {
    this.searchTabRenderer = renderer;
    if (this.expanded && this.activeTab === 'search') {
      this.mountCurrentTab();
    }
  }

  public async updateTenantContext(ctx?: TenantContext): Promise<void> {
    this.tenantCtx = ctx ?? getTenantContext();
    pluginRegistry.clearMessageSidebarContentCache();
    this.renderHeaderContext();
    if (this.expanded) {
      this.refreshActiveTab();
    }
  }

  public refreshActiveTab(): void {
    switch (this.activeTab) {
      case 'messages':
        void this.messagesTab.refresh(false);
        break;
      case 'info':
        void this.infoTab.refresh();
        break;
      case 'runtime':
        void this.runtimeTab.refresh();
        break;
      case 'recent':
        void this.recentTab.load();
        break;
      case 'keystore':
        void this.keystoreView?.refresh(false);
        break;
      case 'settings':
        void this.settingsTab.renderAsync();
        break;
    }
  }

  private renderHeaderContext(): void {
    const ctx = this.tenantCtx;
    if (this.headerTitleEl) {
      this.headerTitleEl.textContent = ctx.activeArtifactId || 'Integration Sweet';
    }
    if (this.headerSubEl) {
      this.headerSubEl.textContent = ctx.activePackageId
        ? `${ctx.host} · ${ctx.activePackageId}`
        : ctx.host;
    }
    if (this.headerEnvBadgeEl) {
      this.headerEnvBadgeEl.className = `ih-env-badge ih-env-badge--${ctx.environmentTier}`;
      clearAndAppend(
        this.headerEnvBadgeEl,
        el('span', { className: 'ih-env-dot' }),
        el('span', { className: 'ih-env-text', textContent: ctx.environmentTier })
      );
    }
    if (this.railEnvDotEl) {
      this.railEnvDotEl.title = `Environment: ${ctx.environmentTier}`;
      this.railEnvDotEl.style.background = ctx.environmentColor;
    }

    if (this.flowActionsBarEl) {
      if (ctx.activeArtifactId || ctx.activePackageId) {
        this.flowActionsBarEl.classList.remove('ih-hidden');
        const monitorBtn = el(
          'button',
          { type: 'button', className: 'ih-flow-action-btn', title: 'Monitor Artifact Messages' },
          createSvgIcon('messages', 13),
          'Monitor'
        );
        monitorBtn.addEventListener('click', (e) => {
          this.navigateInApp(
            navigationManager.buildMonitorMessagesUrl({
              artifactId: ctx.activeArtifactId || '',
              urlExtension: ctx.urlExtension,
              runtimeLocationId: ctx.runtimeLocationId,
            }),
            e
          );
        });

        const manageBtn = el(
          'button',
          { type: 'button', className: 'ih-flow-action-btn', title: 'Manage Integration Content' },
          createSvgIcon('layers', 13),
          'Manage'
        );
        manageBtn.addEventListener('click', (e) => {
          this.navigateInApp(
            navigationManager.buildManageContentUrl({
              artifactId: ctx.activeArtifactId || '',
              urlExtension: ctx.urlExtension,
            }),
            e
          );
        });

        const logsModalBtn = el(
          'button',
          { type: 'button', className: 'ih-flow-action-btn', title: 'Open Full Message Logs Explorer' },
          createSvgIcon('logs', 13),
          'Logs'
        );
        logsModalBtn.addEventListener('click', () => {
          void loadMessageLogsModalModule().then(({ MessageLogsModal }) =>
            MessageLogsModal.open({
              flowId: ctx.activeArtifactId || undefined,
              urlExtension: ctx.urlExtension,
              runtimePathExtension: ctx.runtimePathExtension,
              theme: this.theme,
            })
          );
        });

        const isTraceable = Boolean(ctx.activeArtifactId) && ctx.activeArtifactType !== 'Package';
        this.flowTraceBtn = isTraceable
          ? (el(
              'button',
              {
                id: 'ih-flow-trace-btn',
                type: 'button',
                className: 'ih-flow-action-btn',
                title: 'Toggle TRACE log level ON / OFF',
              },
              createSvgIcon('trace', 13),
              'Trace: OFF'
            ) as HTMLButtonElement)
          : null;
        this.flowTraceBtn?.addEventListener('click', () => void this.toggleArtifactTrace());

        clearAndAppend(
          this.flowActionsBarEl,
          this.flowTraceBtn,
          isTraceable ? monitorBtn : null,
          isTraceable ? manageBtn : null,
          logsModalBtn
        );
      } else {
        this.flowTraceBtn = null;
        this.flowActionsBarEl.classList.add('ih-hidden');
        this.flowActionsBarEl.replaceChildren();
      }
    }
    this.syncTraceButtonsUi();
  }

  private syncTraceButtonsUi(): void {
    const isTraceable =
      Boolean(this.tenantCtx.activeArtifactId) && this.tenantCtx.activeArtifactType !== 'Package';
    const active = isTraceable && TraceManager.getStatus();
    if (this.railTraceDotEl) {
      this.railTraceDotEl.classList.toggle('ih-hidden', !active);
    }
    if (this.railTraceBtn) {
      this.railTraceBtn.classList.toggle('ih-rail-btn-active', active);
      this.railTraceBtn.title = isTraceable
        ? active
          ? `TRACE is ON for ${this.tenantCtx.activeArtifactId} — click to turn OFF`
          : `TRACE is OFF for ${this.tenantCtx.activeArtifactId} — click to turn ON`
        : 'Open an Integration Flow first to turn TRACE ON or OFF';
    }
    if (this.flowTraceBtn) {
      this.flowTraceBtn.className = `ih-flow-action-btn${active ? ' ih-flow-action-btn-active' : ''}`;
      clearAndAppend(
        this.flowTraceBtn,
        createSvgIcon('trace', 13),
        active ? 'Trace: ON' : 'Trace: OFF'
      );
    }
  }

  public async toggleArtifactTrace(): Promise<void> {
    const ctx = this.tenantCtx;
    if (!ctx.activeArtifactId || ctx.activeArtifactType === 'Package') {
      this.showToast('Open an Integration Flow first to turn TRACE ON or OFF.', 'TRACE', 'warning');
      return;
    }
    const nextLevel = TraceManager.getStatus() ? 'INFO' : 'TRACE';
    const ok = await TraceManager.setLogLevel(
      ctx.activeArtifactId,
      nextLevel,
      ctx.urlExtension,
      ctx.runtimeLocationId
    );
    this.syncTraceButtonsUi();
    if (this.expanded && this.activeTab === 'messages') {
      this.messagesTab.render();
    }
    if (ok) {
      this.showToast(
        nextLevel === 'TRACE' ? 'TRACE enabled (~10m keep-alive).' : 'TRACE turned OFF (INFO).',
        ctx.activeArtifactId,
        nextLevel === 'TRACE' ? 'success' : 'info'
      );
    } else {
      this.showToast('Failed to toggle TRACE. Check deployment & permissions.', 'TRACE Error', 'error');
    }
  }

  private toggleJumpMenu(force?: boolean): void {
    this.jumpMenuOpen = force !== undefined ? force : !this.jumpMenuOpen;
    if (!this.jumpMenuEl) return;

    this.jumpMenuEl.classList.toggle('ih-hidden', !this.jumpMenuOpen);
    if (!this.jumpMenuOpen) return;

    const ctx = this.tenantCtx;
    const prefix = ctx.urlExtension ? `/${ctx.urlExtension.replace(/^\/+|\/+$/g, '')}` : '';
    const nodes: HTMLElement[] = [];

    const artifactTargets = ctx.activeArtifactId
      ? buildArtifactJumpTargets({
          artifactId: ctx.activeArtifactId,
          artifactType: ctx.activeRawArtifactType || ctx.activeArtifactType,
          packageId: ctx.activePackageId,
          runtimeLocationId: ctx.runtimeLocationId,
        })
      : [];

    if (artifactTargets.length > 0) {
      nodes.push(el('div', { className: 'ih-jump-header', textContent: 'Current Artifact' }));
      for (const target of artifactTargets) {
        nodes.push(this.buildJumpItem(target, `${prefix}/${target.path}`));
      }
      nodes.push(el('div', { className: 'ih-jump-divider' }));
    }

    // Live Failed Messages (last 1h)
    const failedUrl = `${prefix}/${CPIH_FAILED_MESSAGES_PATH}`;
    const failedBtn = el(
      'button',
      { type: 'button', className: 'ih-jump-item' },
      el('span', { textContent: 'Failed Messages (1h)' }),
      this.failedCount !== null
        ? el('span', { className: 'ih-jump-detail', textContent: String(this.failedCount) })
        : null
    );
    failedBtn.addEventListener('click', () => {
      this.toggleJumpMenu(false);
      this.navigateInApp(failedUrl);
    });
    nodes.push(failedBtn);
    nodes.push(el('div', { className: 'ih-jump-header', textContent: 'SAP Integration Suite' }));

    let lastGroup = '';
    for (const target of CPIH_JUMP_TARGETS) {
      if (lastGroup && target.group !== lastGroup) {
        nodes.push(el('div', { className: 'ih-jump-divider' }));
      }
      lastGroup = target.group;
      nodes.push(this.buildJumpItem(target, `${prefix}/${target.path.replace(/^\/+/, '')}`));
    }

    nodes.push(el('div', { className: 'ih-jump-divider' }));
    nodes.push(el('div', { className: 'ih-jump-header', textContent: 'Utilities' }));

    const addUtilBtn = (label: string, onClick: () => void) => {
      const btn = el('button', { type: 'button', className: 'ih-jump-item' }, el('span', { textContent: label }));
      btn.addEventListener('click', () => {
        this.toggleJumpMenu(false);
        onClick();
      });
      nodes.push(btn);
    };
    addUtilBtn('XML ↔ JSON Converter (Split Modal)', () => void this.openConverterModal());
    addUtilBtn('Data Stores & JMS Explorer', () => void this.openDataStores());
    addUtilBtn('Deep Search & Where-Used', () => void this.openDeepSearch());
    addUtilBtn('Search Credentials (Security Material)', () => void this.openCredentialsModal());

    nodes.push(el('div', { className: 'ih-jump-divider' }));
    nodes.push(el('div', { className: 'ih-jump-header', textContent: 'SAP References' }));
    addUtilBtn('SAP Business Accelerator Hub', () => {
      window.open('https://api.sap.com/package/SAPCloudPlatformIntegration/rest', '_blank', 'noopener,noreferrer');
    });
    addUtilBtn('SAP Integration Suite Help Docs', () => {
      window.open('https://help.sap.com/docs/integration-suite', '_blank', 'noopener,noreferrer');
    });
    addUtilBtn('CPI Internal Headers & Properties', () => {
      window.open(
        'https://help.sap.com/docs/cloud-integration/sap-cloud-integration/headers-and-exchange-properties-provided-by-integration-framework',
        '_blank',
        'noopener,noreferrer'
      );
    });

    clearAndAppend(this.jumpMenuEl, ...nodes);
  }

  private buildJumpItem(target: JumpTarget, url: string): HTMLElement {
    const item = el(
      'button',
      { type: 'button', className: 'ih-jump-item', title: target.label },
      el('span', { textContent: target.label })
    );
    item.addEventListener('click', (e) => {
      this.toggleJumpMenu(false);
      this.navigateInApp(url, e);
    });
    return item;
  }

  public navigateInApp(targetUrl: string, event?: MouseEvent): void {
    const isMac =
      typeof navigator !== 'undefined' &&
      /mac/i.test(navigator.platform || navigator.userAgent || '');
    const hint = isMac ? '⌘+click opens in a new tab.' : 'Ctrl+click opens in a new tab.';
    performSpaNavigation(targetUrl, {
      activeArtifactId: this.tenantCtx.activeArtifactId,
      activeArtifactType: this.tenantCtx.activeArtifactType,
      event,
      onEditBlocked: () => {
        this.showToast(
          `Save or cancel your changes first. ${hint}`,
          'Edit Mode Active',
          'warning'
        );
      },
    });
  }

  public showToast(
    message: string,
    title?: string,
    type: 'info' | 'success' | 'warning' | 'error' = 'info'
  ): void {
    if (!this.toastStackEl) return;
    const toast = el(
      'div',
      { className: `ih-toast ih-toast--${type}` },
      title ? el('div', { className: 'ih-toast-title', textContent: title }) : null,
      el('div', { textContent: message })
    );
    this.toastStackEl.appendChild(toast);
    window.setTimeout(() => toast.remove(), 4500);
  }

  public showPluginPopup(
    content: Node | string,
    title: string,
    opts?: { fullscreen?: boolean }
  ): void {
    if (!this.shadow) return;
    this.activePluginModal?.remove();

    const closeBtn = el('button', {
      type: 'button',
      className: 'ih-icon-btn',
      title: 'Close',
    }, createSvgIcon('close', 16));

    const bodyEl = el('div', { className: 'ih-plugin-dialog-body' });
    if (typeof content === 'string') {
      bodyEl.textContent = content;
    } else {
      bodyEl.appendChild(content);
    }

    const modalAbort = new AbortController();
    const dialog = el(
      'div',
      {
        className: 'ih-plugin-dialog',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': title,
        style: opts?.fullscreen ? 'width: 94vw; height: 90vh;' : undefined,
      },
      el('div', { className: 'ih-plugin-dialog-header' }, el('span', { textContent: title }), closeBtn),
      bodyEl
    );

    const backdrop = el('div', { className: 'ih-plugin-backdrop' }, dialog);
    const close = () => {
      modalAbort.abort();
      backdrop.remove();
      if (this.activePluginModal === backdrop) this.activePluginModal = null;
    };
    closeBtn.addEventListener('click', close);
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) close();
    });
    document.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          close();
        }
      },
      { signal: modalAbort.signal }
    );
    this.lifecycleAbort.signal.addEventListener('abort', close, { once: true });

    this.activePluginModal = backdrop;
    this.shadow.appendChild(backdrop);
  }

  public destroy(): void {
    if (this.badgePollTimer !== null) {
      clearInterval(this.badgePollTimer);
      this.badgePollTimer = null;
    }
    if (this.resizeNotifyTimer !== null) {
      clearTimeout(this.resizeNotifyTimer);
      this.resizeNotifyTimer = null;
    }
    document.documentElement.removeAttribute('data-ih-dock-width');
    document.documentElement.style.removeProperty('--ih-dock-width');
    this.lifecycleAbort.abort();
    this.messagesTab.destroy();
    this.infoTab.destroy();
    this.runtimeTab.destroy();
    this.recentTab.destroy();
    this.fixesTab.destroy();
    this.settingsTab.destroy();
    this.keystoreView?.destroy();
    this.keystoreView = null;
    this.activePluginModal?.remove();
    this.hostEl?.remove();
    this.hostEl = null;
    this.shadow = null;
    this.rootEl = null;
  }
}

export const drawer = new IntegrationDrawer();
export { IntegrationDrawer as Drawer };
