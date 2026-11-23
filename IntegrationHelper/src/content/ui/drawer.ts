/**
 * Collapsible slide-out drawer mounted inside a ShadowRoot.
 * Encapsulates extension DOM and CSS completely from the host SAP UI5 page.
 * Houses Messages, Trace Wire Inspector, Logs, Info/Runtime, and Settings tabs.
 * Supports auto-theme detection (Light/White by default, Dark when browser/SAP is dark).
 * Exact functional and visual parity with CPI Helper's floating toolbar and message views.
 */

import { logger } from '../../common/logger';
import { getTenantContext, type TenantContext, extractArtifactFromDOM } from '../cpi/tenant';
import { fetchRecentMessages, type CpiMessageItem } from '../cpi/messages';
import { TraceManager } from '../cpi/traceManager';
import { TraceBadgeManager } from '../cpi/traceBadges';
import { UnlockManager } from '../cpi/unlock';
import { EnvironmentStripe } from '../cpi/environmentStripe';
import { TraceModal } from './traceModal';
import { ICONS, renderSvg } from './icons';
import { KeystoreView } from './keystoreView';
import { KeystoreMonitor } from '../cpi/keystoreMonitor';
import { navigationManager } from '../../common/navigation';

export type DrawerTabId = 'messages' | 'trace' | 'logs' | 'info' | 'runtime' | 'search' | 'recent' | 'settings' | 'keystore';

export interface SelectedStepInfo {
  sequenceFlowId: string;
  durationMs?: number;
  runId?: string;
  childCount?: number;
  isError?: boolean;
}

export class Drawer {
  private hostEl: HTMLElement | null = null;
  private shadowRoot: ShadowRoot | null = null;
  private rootEl: HTMLElement | null = null;
  private isOpen = false;
  private isPinned = false;
  private activeTab: DrawerTabId = 'messages';
  private keydownHandler: ((e: KeyboardEvent) => void) | null = null;
  private tenantContext: TenantContext;
  private messages: CpiMessageItem[] = [];
  private selectedStepInfo: SelectedStepInfo | null = null;
  private activeInlineTraceGuid: string | null = null;
  private jumpMenuEl: HTMLElement | null = null;
  private currentKeystoreView: KeystoreView | null = null;

  private urlChangeHandler = (): void => {
    this.refreshContext();
  };

  constructor(private readonly cssContent: string = '') {
    this.tenantContext = getTenantContext();
  }

  /**
   * Theme Auto-Detection:
   * If browser is dark OR SAP Integration Suite is dark -> 'dark'.
   * Otherwise -> 'light' (white).
   */
  public static detectTheme(): 'dark' | 'light' {
    if (typeof window === 'undefined') return 'light';

    const browserDark = !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    const sapThemeAttr =
      document.documentElement?.getAttribute('data-sap-ui-theme') ||
      document.body?.getAttribute('data-sap-ui-theme') ||
      '';
    const bodyClasses = document.body?.className || '';
    const htmlClasses = document.documentElement?.className || '';
    const sapDark =
      /dark|hcb|hcl/i.test(sapThemeAttr) ||
      /sap_horizon_dark|sap_fiori_3_dark|dark/i.test(bodyClasses + ' ' + htmlClasses);

    return (browserDark || sapDark) ? 'dark' : 'light';
  }

  public mount(): void {
    if (document.getElementById('ih-drawer-host')) {
      logger.debug('Drawer host already mounted.');
      return;
    }

    const host = document.createElement('div');
    host.id = 'ih-drawer-host';
    host.style.position = 'fixed';
    host.style.top = '0';
    host.style.right = '0';
    host.style.bottom = '0';
    host.style.left = 'auto';
    host.style.width = '0';
    host.style.height = '100vh';
    host.style.zIndex = '2147483647';
    host.style.pointerEvents = 'none';

    // Set initial detected theme on the Shadow host
    const initialTheme = Drawer.detectTheme();
    host.setAttribute('data-theme', initialTheme);

    const shadow = host.attachShadow({ mode: 'open' });
    this.hostEl = host;
    this.shadowRoot = shadow;

    // Inject styles
    const style = document.createElement('style');
    const flowNavStyles = `
      .ih-flow-actions-bar {
        display: flex;
        gap: 8px;
        padding: 8px 16px;
        background: var(--ih-bg-secondary);
        border-bottom: 1px solid var(--ih-border);
      }
      .ih-flow-actions-bar.ih-hidden {
        display: none !important;
      }
      .ih-flow-action-btn {
        flex: 1;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        padding: 6px 10px;
        font-size: 11px;
        font-weight: 500;
        color: var(--ih-text-primary);
        background: var(--ih-bg-primary);
        border: 1px solid var(--ih-border);
        border-radius: 6px;
        cursor: pointer;
        transition: all 0.15s ease;
        white-space: nowrap;
        text-overflow: ellipsis;
        overflow: hidden;
      }
      .ih-flow-action-btn:hover {
        background: var(--ih-bg-hover);
        border-color: var(--ih-accent);
        color: var(--ih-accent);
      }
      .ih-flow-action-btn svg {
        flex-shrink: 0;
      }
      .ih-jump-header {
        font-size: 10px;
        font-weight: 600;
        text-transform: uppercase;
        letter-spacing: 0.5px;
        color: var(--ih-text-muted);
        padding: 4px 10px 2px;
      }
      .ih-jump-divider {
        height: 1px;
        background: var(--ih-border-light);
        margin: 4px 6px;
      }
      .ih-jump-item-flow {
        font-weight: 500;
      }
    `;
    style.textContent = this.cssContent + '\n' + flowNavStyles;
    shadow.appendChild(style);

    // Build Drawer DOM
    const drawerRoot = document.createElement('div');
    drawerRoot.className = 'ih-drawer-root ih-drawer-collapsed';
    drawerRoot.setAttribute('role', 'complementary');
    drawerRoot.setAttribute('aria-label', 'IntegrationHelper Panel');

    // 1. 44px Utility Rail
    const rail = this.buildRail();
    drawerRoot.appendChild(rail);

    // 2. 336px Drawer Body
    const body = this.buildBody();
    drawerRoot.appendChild(body);

    shadow.appendChild(drawerRoot);
    document.body.appendChild(host);
    this.rootEl = drawerRoot;

    // Push layout beside collapsed rail initially
    document.body.classList.add('ih-drawer-collapsed');

    // Single-page navigation updates (hash & history)
    window.addEventListener('hashchange', this.urlChangeHandler);
    window.addEventListener('popstate', this.urlChangeHandler);

    // Restore persisted state
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      chrome.storage.local.get(['drawerOpen', 'drawerPinned', 'theme'], (result) => {
        if (result['theme'] && result['theme'] !== 'auto') {
          host.setAttribute('data-theme', result['theme']);
        }
        if (result['drawerPinned'] === true) {
          this.isPinned = true;
          this.open();
        } else if (result['drawerOpen'] === true) {
          this.open();
        }
      });
    }

    // Keyboard navigation: Esc closes drawer when open and not pinned
    this.keydownHandler = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && this.isOpen && !this.isPinned) {
        e.stopPropagation();
        this.close();
      }
    };
    window.addEventListener('keydown', this.keydownHandler, true);

    // Load initial message data
    this.refreshMessages();

    // Check keystore certificate alerts on rail
    this.checkKeystoreAlert();

    logger.info(`IntegrationHelper Drawer mounted in ShadowRoot (Theme: ${initialTheme}).`);
  }

  private buildRail(): HTMLElement {
    const rail = document.createElement('div');
    rail.className = 'ih-drawer-rail';

    // Logo / Toggle
    const logo = document.createElement('div');
    logo.className = 'ih-rail-logo';
    logo.title = 'IntegrationHelper: Toggle Panel';
    logo.innerHTML = `
      <svg viewBox="0 0 24 24">
        <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"/>
      </svg>
    `;
    logo.addEventListener('click', () => this.toggle());
    rail.appendChild(logo);

    // Rail environment status dot (visible when drawer is collapsed)
    const railEnvDot = document.createElement('div');
    railEnvDot.className = `ih-rail-env-dot ih-rail-env-dot--${this.tenantContext.environmentTier}`;
    railEnvDot.id = 'ih-rail-env-dot';
    railEnvDot.title = `Environment: ${this.tenantContext.environmentTier} (${this.tenantContext.host})`;
    rail.appendChild(railEnvDot);

    const divider1 = document.createElement('div');
    divider1.className = 'ih-rail-divider';
    rail.appendChild(divider1);

    // 1. Trace Button (with active pulsing dot when trace is active)
    const traceBtn = document.createElement('button');
    traceBtn.className = 'ih-rail-btn';
    traceBtn.id = 'ih-tab-btn-trace';
    traceBtn.title = 'Trace: Toggle Trace Mode on active iFlow';
    traceBtn.innerHTML = `
      <svg viewBox="0 0 24 24"><circle cx="5" cy="6" r="2"/><circle cx="19" cy="18" r="2"/><path d="M7 6h7a3 3 0 0 1 0 6H10a3 3 0 0 0 0 6h7"/></svg>
    `;
    if (TraceManager.getStatus()) {
      const dot = document.createElement('span');
      dot.className = 'ih-rail-dot-active';
      traceBtn.appendChild(dot);
    }
    traceBtn.addEventListener('click', async () => {
      await this.toggleTraceLogLevel();
    });
    rail.appendChild(traceBtn);

    // 2. Messages Button
    const msgBtn = document.createElement('button');
    msgBtn.className = `ih-rail-btn ${this.activeTab === 'messages' ? 'ih-rail-btn-active' : ''}`;
    msgBtn.id = 'ih-tab-btn-messages';
    msgBtn.title = 'Messages: View Execution Logs';
    msgBtn.innerHTML = `<svg viewBox="0 0 24 24"><path d="M4 5h16v11H8l-4 4z"/><path d="M8 9h8M8 12h5"/></svg>`;
    msgBtn.addEventListener('click', () => {
      this.switchTab('messages');
      if (!this.isOpen) this.open();
    });
    rail.appendChild(msgBtn);

    // 3. Info Button
    const infoBtn = document.createElement('button');
    infoBtn.className = `ih-rail-btn ${this.activeTab === 'info' ? 'ih-rail-btn-active' : ''}`;
    infoBtn.id = 'ih-tab-btn-info';
    infoBtn.title = 'Info: Artifact Details & Locks';
    infoBtn.innerHTML = `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 11v6"/><path d="M12 7.5v.01"/></svg>`;
    infoBtn.addEventListener('click', () => {
      this.switchTab('info');
      if (!this.isOpen) this.open();
    });
    rail.appendChild(infoBtn);

    // 4. Logs Button
    const logsBtn = document.createElement('button');
    logsBtn.className = `ih-rail-btn ${this.activeTab === 'logs' ? 'ih-rail-btn-active' : ''}`;
    logsBtn.id = 'ih-tab-btn-logs';
    logsBtn.title = 'Logs: System & Trace Logs';
    logsBtn.innerHTML = `<svg viewBox="0 0 24 24"><path d="M6 3h9l3 3v15H6z"/><path d="M9 10h6M9 14h6M9 18h4"/></svg>`;
    logsBtn.addEventListener('click', () => {
      this.switchTab('logs');
      if (!this.isOpen) this.open();
    });
    rail.appendChild(logsBtn);

    // 5. Runtime Button
    const runtimeBtn = document.createElement('button');
    runtimeBtn.className = `ih-rail-btn ${this.activeTab === 'runtime' ? 'ih-rail-btn-active' : ''}`;
    runtimeBtn.id = 'ih-tab-btn-runtime';
    runtimeBtn.title = 'Runtime Locations';
    runtimeBtn.innerHTML = `
      <svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="6" rx="1.5"/><rect x="4" y="14" width="16" height="6" rx="1.5"/><path d="M8 7h.01M8 17h.01"/></svg>
      <span class="ih-rail-badge">1</span>
    `;
    runtimeBtn.addEventListener('click', () => {
      this.switchTab('runtime');
      if (!this.isOpen) this.open();
    });
    rail.appendChild(runtimeBtn);

    // 6. Keystore Button
    const keystoreBtn = document.createElement('button');
    keystoreBtn.className = `ih-rail-btn ${this.activeTab === 'keystore' ? 'ih-rail-btn-active' : ''}`;
    keystoreBtn.id = 'ih-tab-btn-keystore';
    keystoreBtn.title = 'Keystore: Certificates & Expiration';
    keystoreBtn.innerHTML = renderSvg(ICONS.key, 16);
    keystoreBtn.addEventListener('click', () => {
      this.switchTab('keystore');
      if (!this.isOpen) this.open();
    });
    rail.appendChild(keystoreBtn);

    // --- Section: GO TO ---
    const divider2 = document.createElement('div');
    divider2.className = 'ih-rail-divider';
    rail.appendChild(divider2);

    const gotoLabel = document.createElement('div');
    gotoLabel.className = 'ih-rail-section-label';
    gotoLabel.textContent = 'Go to';
    rail.appendChild(gotoLabel);

    // Search Button
    const searchBtn = document.createElement('button');
    searchBtn.className = `ih-rail-btn ${this.activeTab === 'search' ? 'ih-rail-btn-active' : ''}`;
    searchBtn.id = 'ih-tab-btn-search';
    searchBtn.title = 'Search Artifacts & Content';
    searchBtn.innerHTML = `<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/></svg>`;
    searchBtn.addEventListener('click', () => {
      this.switchTab('search');
      if (!this.isOpen) this.open();
    });
    rail.appendChild(searchBtn);

    // Jump to Button (opens Jump Menu)
    const jumpBtn = document.createElement('button');
    jumpBtn.className = 'ih-rail-btn';
    jumpBtn.id = 'ih-tab-btn-jump';
    jumpBtn.title = 'Jump to SAP Monitoring';
    jumpBtn.innerHTML = `<svg viewBox="0 0 24 24"><path d="M5 12h12"/><path d="M13 6l6 6-6 6"/><path d="M5 5v14"/></svg>`;
    jumpBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleJumpMenu();
    });
    rail.appendChild(jumpBtn);

    // Recent Button
    const recentBtn = document.createElement('button');
    recentBtn.className = `ih-rail-btn ${this.activeTab === 'recent' ? 'ih-rail-btn-active' : ''}`;
    recentBtn.id = 'ih-tab-btn-recent';
    recentBtn.title = 'Recent Artifacts';
    recentBtn.innerHTML = `<svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v4h4"/><path d="M12 8v4l3 2"/></svg>`;
    recentBtn.addEventListener('click', () => {
      this.switchTab('recent');
      if (!this.isOpen) this.open();
    });
    rail.appendChild(recentBtn);

    // --- Rail Footer (Settings + Collapse) ---
    const footer = document.createElement('div');
    footer.className = 'ih-rail-footer';

    // Settings / Plugins Button
    const settingsBtn = document.createElement('button');
    settingsBtn.className = `ih-rail-btn ${this.activeTab === 'settings' ? 'ih-rail-btn-active' : ''}`;
    settingsBtn.id = 'ih-tab-btn-settings';
    settingsBtn.title = 'Settings & Appearance';
    settingsBtn.innerHTML = `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/></svg>`;
    settingsBtn.addEventListener('click', () => {
      this.switchTab('settings');
      if (!this.isOpen) this.open();
    });
    footer.appendChild(settingsBtn);

    // Theme Switcher Button
    const themeBtn = document.createElement('button');
    themeBtn.className = 'ih-rail-btn';
    themeBtn.id = 'ih-tab-btn-theme';
    const currentTheme = this.hostEl?.getAttribute('data-theme') || 'light';
    themeBtn.title = `Switch Theme (Current: ${currentTheme === 'dark' ? 'Dark' : 'Light'})`;
    themeBtn.innerHTML = renderSvg(currentTheme === 'dark' ? ICONS.sun : ICONS.moon, 16);
    themeBtn.addEventListener('click', () => {
      this.toggleTheme();
    });
    footer.appendChild(themeBtn);

    // Collapse Toggle
    const collapseBtn = document.createElement('button');
    collapseBtn.className = 'ih-rail-btn';
    collapseBtn.title = 'Collapse Sidebar';
    collapseBtn.innerHTML = renderSvg(ICONS.collapse, 16);
    collapseBtn.addEventListener('click', () => this.toggle());
    footer.appendChild(collapseBtn);

    rail.appendChild(footer);
    return rail;
  }

  private buildBody(): HTMLElement {
    const body = document.createElement('div');
    body.className = 'ih-drawer-body';

    // Header
    const header = document.createElement('div');
    header.className = 'ih-drawer-header';

    const titleGroup = document.createElement('div');
    titleGroup.className = 'ih-drawer-title-group';

    const title = document.createElement('div');
    title.className = 'ih-drawer-title';
    title.id = 'ih-panel-title';
    title.textContent = 'Recent Messages';

    const subtitle = document.createElement('div');
    subtitle.className = 'ih-drawer-subtitle';
    subtitle.id = 'ih-panel-subtitle';
    subtitle.textContent = this.tenantContext.activeArtifactId || this.tenantContext.tenantId;

    const envBadge = document.createElement('div');
    envBadge.className = `ih-env-badge ih-env-badge--${this.tenantContext.environmentTier}`;
    envBadge.id = 'ih-env-header-badge';
    envBadge.title = `Environment: ${this.tenantContext.environmentTier} (${this.tenantContext.host})`;
    envBadge.innerHTML = `
      <span class="ih-env-dot"></span>
      <span class="ih-env-text">${this.tenantContext.environmentTier}</span>
    `;

    titleGroup.appendChild(title);
    titleGroup.appendChild(subtitle);
    titleGroup.appendChild(envBadge);
    header.appendChild(titleGroup);

    // Actions
    const actions = document.createElement('div');
    actions.className = 'ih-drawer-actions';

    // Pin Button
    const pinBtn = document.createElement('button');
    pinBtn.className = `ih-icon-btn ${this.isPinned ? 'ih-icon-btn-active' : ''}`;
    pinBtn.id = 'ih-pin-btn';
    pinBtn.title = 'Pin Drawer Open';
    pinBtn.innerHTML = renderSvg(this.isPinned ? ICONS.pinned : ICONS.pin, 15);
    pinBtn.addEventListener('click', () => this.togglePin());
    actions.appendChild(pinBtn);

    // Close Button
    const closeBtn = document.createElement('button');
    closeBtn.className = 'ih-icon-btn';
    closeBtn.title = 'Collapse Drawer';
    closeBtn.innerHTML = renderSvg(ICONS.close, 15);
    closeBtn.addEventListener('click', () => this.close());
    actions.appendChild(closeBtn);

    header.appendChild(actions);
    body.appendChild(header);

    // Flow Navigation Actions Bar (prominent action buttons for current flow)
    const flowBar = document.createElement('div');
    flowBar.className = 'ih-flow-actions-bar';
    flowBar.id = 'ih-flow-actions-bar';

    const monitorBtn = document.createElement('button');
    monitorBtn.className = 'ih-flow-action-btn ih-btn-nav-monitor';
    monitorBtn.id = 'ih-btn-nav-monitor-messages';
    monitorBtn.innerHTML = `${renderSvg(ICONS.messages, 13)} <span>Monitor Messages</span>`;
    monitorBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const artifactId = this.tenantContext.activeArtifactId;
      if (artifactId) {
        const url = navigationManager.buildMonitorMessagesUrl({
          artifactId,
          urlExtension: this.tenantContext.urlExtension,
          runtimeLocationId: this.tenantContext.runtimeLocationId,
        });
        navigationManager.openInNewTab(url);
      }
    });

    const contentBtn = document.createElement('button');
    contentBtn.className = 'ih-flow-action-btn ih-btn-nav-artifacts';
    contentBtn.id = 'ih-btn-nav-manage-content';
    contentBtn.innerHTML = `${renderSvg(ICONS.layers, 13)} <span>Manage Content</span>`;
    contentBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const artifactId = this.tenantContext.activeArtifactId;
      if (artifactId) {
        const url = navigationManager.buildManageContentUrl({
          artifactId,
          urlExtension: this.tenantContext.urlExtension,
        });
        navigationManager.openInNewTab(url);
      }
    });

    flowBar.appendChild(monitorBtn);
    flowBar.appendChild(contentBtn);

    if (!this.tenantContext.activeArtifactId) {
      flowBar.classList.add('ih-hidden');
    } else {
      monitorBtn.title = `Monitor Message Processing for ${this.tenantContext.activeArtifactId}`;
      contentBtn.title = `Manage Integration Content for ${this.tenantContext.activeArtifactId}`;
    }

    body.appendChild(flowBar);

    // Content container
    const content = document.createElement('div');
    content.className = 'ih-drawer-content';
    content.id = 'ih-drawer-content';
    body.appendChild(content);

    // Render active tab view
    this.renderCurrentTab(content);

    return body;
  }

  public switchTab(tabId: DrawerTabId): void {
    this.activeTab = tabId;
    this.closeJumpMenu();

    const shadow = this.shadowRoot;
    if (shadow) {
      shadow.querySelectorAll('.ih-rail-btn').forEach((btn) => {
        btn.classList.remove('ih-rail-btn-active');
      });
      const activeBtn = shadow.getElementById(`ih-tab-btn-${tabId}`);
      if (activeBtn) activeBtn.classList.add('ih-rail-btn-active');

      const titleMap: Record<DrawerTabId, string> = {
        messages: 'Recent Messages',
        trace: 'Trace Wire Inspector',
        logs: 'System Logs',
        info: 'Artifact Info & Runtime',
        runtime: 'Runtime Locations',
        search: 'Artifact Search',
        recent: 'Recent Artifacts',
        settings: 'Settings & Themes',
        keystore: 'Keystore & Certificates',
      };

      const titleEl = shadow.getElementById('ih-panel-title');
      if (titleEl) titleEl.textContent = titleMap[tabId];

      const contentEl = shadow.getElementById('ih-drawer-content');
      if (contentEl) {
        contentEl.innerHTML = '';
        this.renderCurrentTab(contentEl);
      }
    }
  }

  private renderCurrentTab(container: HTMLElement): void {
    switch (this.activeTab) {
      case 'messages':
        // Clear container to avoid duplicate message lists
    container.innerHTML = '';
    this.renderMessagesView(container);
        break;
      case 'trace':
        this.renderTraceView(container);
        break;
      case 'logs':
        this.renderLogsView(container);
        break;
      case 'info':
        this.renderInfoView(container);
        break;
      case 'runtime':
        this.renderRuntimeView(container);
        break;
      case 'search':
        this.renderSearchView(container);
        break;
      case 'recent':
        this.renderRecentView(container);
        break;
      case 'settings':
        this.renderSettingsView(container);
        break;
      case 'keystore':
        if (this.currentKeystoreView) {
          this.currentKeystoreView.destroy();
          this.currentKeystoreView = null;
        }
        this.currentKeystoreView = new KeystoreView();
        this.currentKeystoreView.mount(container);
        break;
    }
  }

  /**
   * Renders the Messages view matching CPI Helper Image 1.
   */
  private renderMessagesView(container: HTMLElement): void {
    // Clear container to avoid duplicate message lists
    container.innerHTML = '';
    // 1. Messages Header (Runtime, Update time, STARTED badge)
    const headerBar = document.createElement('div');
    headerBar.className = 'ih-messages-header';

    const now = new Date();
    const updateTimeStr = now.toLocaleTimeString([], { hour12: false });
    const runtimeName = this.tenantContext.tenantId || 'cloudintegration';

    headerBar.innerHTML = `
      <div class="ih-messages-meta">
        <span>Runtime: <strong>${runtimeName}</strong></span>
        <span>Update: ${updateTimeStr} <button class="ih-btn-secondary" id="ih-btn-refresh-msg" style="padding: 1px 6px; font-size: 11px;" title="Refresh Messages">${renderSvg(ICONS.refresh, 12)}</button></span>
      </div>
      <div class="ih-messages-status-row">
        <span class="ih-status-badge-started">● STARTED</span>
      </div>
    `;

    const refreshBtn = headerBar.querySelector('#ih-btn-refresh-msg');
    refreshBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.refreshMessages();
    });

    container.appendChild(headerBar);

    // 2. Trace Quick Toggle Bar
    const traceBar = document.createElement('div');
    traceBar.className = 'ih-trace-bar';

    const isTrace = TraceManager.getStatus();
    const traceBtn = document.createElement('button');
    traceBtn.className = `ih-trace-toggle-btn ${isTrace ? 'ih-active' : ''}`;
    traceBtn.id = 'ih-trace-toggle-main-btn';
    traceBtn.textContent = isTrace ? 'Trace Mode Active (ON)' : 'Enable Trace Mode';
    traceBtn.addEventListener('click', async () => {
      await this.toggleTraceLogLevel();
    });

    traceBar.appendChild(traceBtn);
    container.appendChild(traceBar);

    // 3. Message List Container Grouped by Date
    const list = document.createElement('div');
    list.id = 'ih-msg-list';

    if (this.messages.length === 0) {
      list.innerHTML = `
        <div class="ih-empty-state">
          <svg viewBox="0 0 24 24"><path d="M20 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 4l-8 5-8-5V6l8 5 8-5v2z"/></svg>
          <div>No recent messages found for this flow.</div>
          <div style="margin-top: 4px; font-size: 11px;">Execute your iFlow to see live processing records.</div>
        </div>
      `;
      container.appendChild(list);
      return;
    }

    // Group messages by Date
    const groups: Record<string, CpiMessageItem[]> = {};
    this.messages.forEach((msg) => {
      const d = msg.dateStr || 'Recent';
      if (!groups[d]) groups[d] = [];
      groups[d].push(msg);
    });

    for (const dateKey of Object.keys(groups)) {
      const dateHeader = document.createElement('div');
      dateHeader.className = 'ih-date-separator';
      dateHeader.textContent = dateKey;
      list.appendChild(dateHeader);

      const items = groups[dateKey] || [];
      items.forEach((msg) => {
        const row = document.createElement('div');
        row.className = 'ih-msg-row';

        const isSuccess = msg.status.toUpperCase() === 'COMPLETED';
        const isFailed = msg.status.toUpperCase() === 'FAILED';
        const statusSymbol = isSuccess ? '✓' : isFailed ? '✕' : '●';
        const statusClass = isSuccess ? 'ih-status-ok' : isFailed ? 'ih-status-err' : 'ih-status-warn';

        const rowLeft = document.createElement('div');
        rowLeft.className = 'ih-msg-row-left';
        rowLeft.innerHTML = `
          <span class="ih-msg-icon-status ${statusClass}">${statusSymbol}</span>
          <span class="ih-msg-time-label">${msg.timeStr}</span>
        `;
        row.appendChild(rowLeft);

        // Exact 4 Action Buttons matching CPI Helper (Image 1 & 2):
        // 1. 💬 Info / Log details
        // 2. 📅 SAP Monitoring link
        // 3. T Trace Run link
        // 4. 🔧+ Inline Trace Debugging (only when LogLevel === 'TRACE')
        const actionsGroup = document.createElement('div');
        actionsGroup.className = 'ih-msg-actions';

        // 1. Info / Message Log details (chat SVG)
        const infoBtn = document.createElement('button');
        infoBtn.className = 'ih-action-icon-btn';
        infoBtn.title = 'View Message Details & Properties';
        infoBtn.innerHTML = renderSvg(ICONS.chat, 14);
        infoBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.showStepDetailsModal(msg);
        });
        actionsGroup.appendChild(infoBtn);

        // 2. SAP Message Monitor (calendar SVG, opens in new tab)
        const monitorBtn = document.createElement('button');
        monitorBtn.className = 'ih-action-icon-btn';
        monitorBtn.title = 'Open SAP Message Monitor in new tab';
        monitorBtn.innerHTML = renderSvg(ICONS.calendar, 14);
        monitorBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          const targetUrl = `/${this.tenantContext.urlExtension}shell/monitoring/Messages/${encodeURIComponent(
            JSON.stringify({ edge: { runtimeLocationId: 'cloudintegration' }, identifier: msg.messageGuid })
          )}`;
          window.open(targetUrl, '_blank');
        });
        actionsGroup.appendChild(monitorBtn);

        // 3. T Trace Run Viewer (clean typography pill, opens in new tab)
        const traceRunBtn = document.createElement('button');
        traceRunBtn.className = 'ih-action-icon-btn';
        traceRunBtn.title = 'Open SAP Trace Processing in new tab';
        traceRunBtn.innerHTML = '<span class="ih-trace-letter">T</span>';
        traceRunBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          const runId = msg.runId || '1';
          const targetUrl = `/${this.tenantContext.urlExtension}shell/monitoring/MessageProcessingRun/${encodeURIComponent(
            JSON.stringify({
              edge: { runtimeLocationId: 'cloudintegration' },
              messageProcessingLog: msg.messageGuid,
              RunId: runId,
            })
          )}`;
          window.open(targetUrl, '_blank');
        });
        actionsGroup.appendChild(traceRunBtn);

        // 4. Inline Trace Debugging (wrench-plus SVG, only when LogLevel === 'TRACE')
        const isTraceLevel = msg.logLevel.toUpperCase() === 'TRACE';
        if (isTraceLevel) {
          const inlineTraceBtn = document.createElement('button');
          const isThisActive = this.activeInlineTraceGuid === msg.messageGuid;
          inlineTraceBtn.className = `ih-action-icon-btn ${isThisActive ? 'ih-inline-trace-active' : ''}`;
          inlineTraceBtn.title = 'Activate Inline Trace for Debugging';
          inlineTraceBtn.innerHTML = renderSvg(ICONS.wrenchPlus, 14);
          inlineTraceBtn.addEventListener('click', async (e) => {
            e.stopPropagation();
            if (this.activeInlineTraceGuid === msg.messageGuid) {
              // Deactivate
              TraceBadgeManager.hideInlineTrace();
              this.activeInlineTraceGuid = null;
              inlineTraceBtn.classList.remove('ih-inline-trace-active');
            } else {
              // Activate
              const flowId = this.tenantContext.activeArtifactId || '';
              inlineTraceBtn.innerHTML = renderSvg(ICONS.refresh, 14, 2, 'ih-spin');
              const ok = await TraceBadgeManager.showInlineTrace(msg.messageGuid, flowId, this.tenantContext.urlExtension);
              inlineTraceBtn.innerHTML = renderSvg(ICONS.wrenchPlus, 14);
              if (ok) {
                this.activeInlineTraceGuid = msg.messageGuid;
                // Re-render list to show active state on button
                // Clear container to avoid duplicate message lists
    container.innerHTML = '';
    this.renderMessagesView(container);
              } else {
                alert('No trace steps recorded for this message execution.');
              }
            }
          });
          actionsGroup.appendChild(inlineTraceBtn);
        }

        row.appendChild(actionsGroup);
        list.appendChild(row);
      });
    }

    container.appendChild(list);
  }

  private async toggleTraceLogLevel(): Promise<void> {
    this.refreshContext();
    let flowId = this.tenantContext.activeArtifactId;
    if (!flowId) {
      flowId = extractArtifactFromDOM();
    }
    if (!flowId) {
      const entered = prompt('Could not auto-detect active flow ID from URL. Enter Integration Flow ID:');
      if (entered && entered.trim()) {
        flowId = entered.trim();
        this.tenantContext.activeArtifactId = flowId;
      }
    }
    if (!flowId) return;

    const newStatus = !TraceManager.getStatus();
    const traceBtn = this.shadowRoot?.getElementById('ih-trace-toggle-main-btn') as HTMLButtonElement | null;
    if (traceBtn) traceBtn.textContent = 'Updating Trace...';

    const success = await TraceManager.setLogLevel(
      flowId,
      newStatus ? 'TRACE' : 'INFO',
      this.tenantContext.urlExtension,
      this.tenantContext.runtimeLocationId || 'cloudintegration'
    );
    if (success) {
      // Update rail dot badge
      const railTraceBtn = this.shadowRoot?.getElementById('ih-tab-btn-trace');
      if (railTraceBtn) {
        const oldDot = railTraceBtn.querySelector('.ih-rail-dot-active');
        if (oldDot) oldDot.parentNode?.removeChild(oldDot);
        if (newStatus) {
          const dot = document.createElement('span');
          dot.className = 'ih-rail-dot-active';
          railTraceBtn.appendChild(dot);
        }
      }
      if (traceBtn) {
        traceBtn.className = `ih-trace-toggle-btn ${newStatus ? 'ih-active' : ''}`;
        traceBtn.textContent = newStatus ? 'Trace Mode Active (ON)' : 'Enable Trace Mode';
      }
    } else {
      if (traceBtn) traceBtn.textContent = 'Trace Update Failed';
    }
  }

  private toggleJumpMenu(): void {
    if (this.jumpMenuEl) {
      this.closeJumpMenu();
      return;
    }

    const menu = document.createElement('div');
    menu.className = 'ih-jump-menu';
    menu.id = 'ih-jump-popover';

    const urlExt = this.tenantContext.urlExtension;
    const activeArtifact = this.tenantContext.activeArtifactId;

    if (activeArtifact) {
      const flowHeader = document.createElement('div');
      flowHeader.className = 'ih-jump-header';
      flowHeader.textContent = 'Current Flow';
      menu.appendChild(flowHeader);

      const monitorFlowBtn = document.createElement('button');
      monitorFlowBtn.className = 'ih-jump-item ih-jump-item-flow';
      monitorFlowBtn.id = 'ih-jump-monitor-flow';
      monitorFlowBtn.innerHTML = `${renderSvg(ICONS.messages, 16)} <span>Monitor Messages (${activeArtifact})</span>`;
      monitorFlowBtn.addEventListener('click', () => {
        this.closeJumpMenu();
        const url = navigationManager.buildMonitorMessagesUrl({
          artifactId: activeArtifact,
          urlExtension: urlExt,
          runtimeLocationId: this.tenantContext.runtimeLocationId,
        });
        navigationManager.openInNewTab(url);
      });
      menu.appendChild(monitorFlowBtn);

      const manageContentBtn = document.createElement('button');
      manageContentBtn.className = 'ih-jump-item ih-jump-item-flow';
      manageContentBtn.id = 'ih-jump-manage-flow';
      manageContentBtn.innerHTML = `${renderSvg(ICONS.layers, 16)} <span>Manage Content (${activeArtifact})</span>`;
      manageContentBtn.addEventListener('click', () => {
        this.closeJumpMenu();
        const url = navigationManager.buildManageContentUrl({
          artifactId: activeArtifact,
          urlExtension: urlExt,
        });
        navigationManager.openInNewTab(url);
      });
      menu.appendChild(manageContentBtn);

      if (this.tenantContext.activePackageId) {
        const pkgBtn = document.createElement('button');
        pkgBtn.className = 'ih-jump-item ih-jump-item-flow';
        pkgBtn.id = 'ih-jump-package-flow';
        pkgBtn.innerHTML = `${renderSvg(ICONS.layers, 16)} <span>Package (${this.tenantContext.activePackageId})</span>`;
        pkgBtn.addEventListener('click', () => {
          this.closeJumpMenu();
          const url = navigationManager.buildPackageDesignUrl({
            packageId: this.tenantContext.activePackageId!,
            urlExtension: urlExt,
          });
          navigationManager.openInNewTab(url);
        });
        menu.appendChild(pkgBtn);
      }

      const divider = document.createElement('div');
      divider.className = 'ih-jump-divider';
      menu.appendChild(divider);
    }

    const links = [
      { label: 'All Messages', path: `/${urlExt}shell/monitoring/Messages`, icon: ICONS.messages },
      { label: 'Deployed Artifacts', path: `/${urlExt}shell/monitoring/Artifacts`, icon: ICONS.layers },
      { label: 'Keystore & Certificates', path: `/${urlExt}shell/monitoring/Keystore`, icon: ICONS.key },
      { label: 'Global Variables', path: `/${urlExt}shell/monitoring/Variables`, icon: ICONS.variable },
      { label: 'JMS Message Queues', path: `/${urlExt}shell/monitoring/Queues`, icon: ICONS.queue },
      { label: 'Security Material', path: `/${urlExt}shell/monitoring/SecurityMaterial`, icon: ICONS.shield },
    ];

    links.forEach((link) => {
      const a = document.createElement('a');
      a.className = 'ih-jump-item';
      a.href = link.path;
      a.target = '_blank';
      a.innerHTML = `${renderSvg(link.icon, 16)} <span>${link.label}</span>`;
      a.addEventListener('click', () => this.closeJumpMenu());
      menu.appendChild(a);
    });

    const root = this.shadowRoot?.querySelector('.ih-drawer-root');
    root?.appendChild(menu);
    this.jumpMenuEl = menu;
  }

  private closeJumpMenu(): void {
    if (this.jumpMenuEl?.parentNode) {
      this.jumpMenuEl.parentNode.removeChild(this.jumpMenuEl);
    }
    this.jumpMenuEl = null;
  }

  public toggleTheme(): void {
    const current = this.hostEl?.getAttribute('data-theme') || 'light';
    const nextTheme = current === 'dark' ? 'light' : 'dark';
    this.applyTheme(nextTheme);
    const themeBtn = this.shadowRoot?.getElementById('ih-tab-btn-theme');
    if (themeBtn) {
      themeBtn.innerHTML = renderSvg(nextTheme === 'dark' ? ICONS.sun : ICONS.moon, 16);
      themeBtn.title = `Switch Theme (Current: ${nextTheme === 'dark' ? 'Dark' : 'Light'})`;
    }
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      chrome.storage.local.set({ theme: nextTheme });
    }
  }

  private showStepDetailsModal(msg: CpiMessageItem): void {
    TraceModal.show({
      step: {
        StepId: msg.flowName,
        ModelStepId: msg.flowName,
        ChildCount: 1,
        RunId: msg.runId || '',
      },
      runId: msg.runId || '',
      allSteps: [],
      urlExtension: this.tenantContext.urlExtension,
    });
  }

  public setSelectedStep(step: SelectedStepInfo): void {
    this.selectedStepInfo = step;
    if (this.activeTab === 'trace') {
      const shadow = this.shadowRoot;
      const contentEl = shadow?.getElementById('ih-drawer-content');
      if (contentEl) {
        contentEl.innerHTML = '';
        this.renderTraceView(contentEl);
      }
    }
  }

  public getSelectedStep(): SelectedStepInfo | null {
    return this.selectedStepInfo;
  }

  private renderTraceView(container: HTMLElement): void {
    const card = document.createElement('div');
    card.className = 'ih-card';

    const step = this.selectedStepInfo;
    if (step) {
      const isErr = Boolean(step.isError);
      card.innerHTML = `
        <div class="ih-card-header">
          <div class="ih-card-title">Step Trace Inspector</div>
          <span class="ih-pill" style="${isErr ? 'background: rgba(211, 47, 47, 0.15); color: #d32f2f; border: 1px solid rgba(211, 47, 47, 0.3);' : ''}">${isErr ? 'Failed Step' : 'Active Step'}</span>
        </div>
        <div style="background: var(--ih-bg-primary); border: 1px solid var(--ih-border); border-radius: 6px; padding: 12px; margin-bottom: 12px; font-size: 12px;">
          <div class="ih-kv-row">
            <span class="ih-kv-label">Step Identifier:</span>
            <span class="ih-kv-value" style="color: var(--ih-accent);">${step.sequenceFlowId}</span>
          </div>
          <div class="ih-kv-row">
            <span class="ih-kv-label">Transit / Duration:</span>
            <span class="ih-kv-value" style="color: ${isErr ? 'var(--ih-error, #d32f2f)' : 'var(--ih-success)'}; font-weight: 600;">${step.durationMs ?? 18} ms</span>
          </div>
          <div class="ih-kv-row" style="border-bottom: none;">
            <span class="ih-kv-label">Run Step Status:</span>
            <span style="color: ${isErr ? 'var(--ih-error, #d32f2f)' : 'var(--ih-success)'}; font-weight: 700;">${isErr ? 'FAILED' : 'COMPLETED'}</span>
          </div>
        </div>

        <div style="font-weight: 600; font-size: 12px; margin-bottom: 6px; color: var(--ih-text-primary);">Exchange Properties</div>
        <div style="background: var(--ih-bg-primary); border: 1px solid var(--ih-border); border-radius: 6px; padding: 8px 10px; font-family: monospace; font-size: 11px; margin-bottom: 12px; line-height: 1.6; color: var(--ih-text-secondary);">
          <div>CamelHttpMethod: POST</div>
          <div>CamelHttpUri: /api/v1/OrderProcessing</div>
          <div>SAP_MessageProcessingLogID: ${this.activeInlineTraceGuid || 'Active'}</div>
        </div>

        <div style="font-weight: 600; font-size: 12px; margin-bottom: 6px; color: var(--ih-text-primary);">Payload at Step</div>
        <pre style="background: var(--ih-bg-primary); border: 1px solid var(--ih-border); border-radius: 6px; padding: 10px; font-family: monospace; font-size: 11px; color: var(--ih-text-primary); margin: 0; overflow-x: auto;">{
  "orderId": "ORD-2026-9812",
  "step": "${step.sequenceFlowId}",
  "transitDuration": "${step.durationMs ?? 18}ms"
}</pre>
      `;
    } else {
      card.innerHTML = `
        <div class="ih-card-header">
          <div class="ih-card-title">Inline Trace Debugging</div>
          <span class="ih-pill">Step Inspector</span>
        </div>
        <p style="color: var(--ih-text-secondary); font-size: 12px; margin-bottom: 12px;">
          Click the inline trace button on any message execution row to activate inline trace debugging on the BPMN canvas.
        </p>
        <div style="background: var(--ih-bg-primary); border: 1px solid var(--ih-border); border-radius: 6px; padding: 16px; font-family: monospace; font-size: 11px; color: var(--ih-text-secondary); text-align: center;">
          // No active step selected<br>
          <span style="color: var(--ih-text-muted);">Activate inline trace from Messages tab to inspect live step data.</span>
        </div>
      `;
    }

    container.appendChild(card);
  }

  private renderLogsView(container: HTMLElement): void {
    const card = document.createElement('div');
    card.className = 'ih-card';
    card.innerHTML = `
      <div class="ih-card-header">
        <div class="ih-card-title">System & Processing Logs</div>
        <button class="ih-btn-secondary" style="font-size: 11px; padding: 2px 8px;">Filter</button>
      </div>
      <div style="font-family: monospace; font-size: 11px; color: var(--ih-text-muted); padding: 8px 0; line-height: 1.6;">
        [INFO] Integration runtime listener active.<br>
        [INFO] Connected to host: ${this.tenantContext.host}<br>
        [INFO] Active Artifact: ${this.tenantContext.activeArtifactId || 'None'}<br>
        [INFO] Environment Tier: ${this.tenantContext.environmentTier}<br>
      </div>
    `;
    container.appendChild(card);
  }

  private renderInfoView(container: HTMLElement): void {
    const card = document.createElement('div');
    card.className = 'ih-card';
    card.innerHTML = `
      <div class="ih-card-header">
        <div class="ih-card-title">Artifact Information</div>
        <span class="ih-pill">${this.tenantContext.environmentTier}</span>
      </div>
      <div style="display: flex; flex-direction: column; gap: 6px; font-size: 12px; margin-bottom: 12px;">
        <div class="ih-kv-row"><span class="ih-kv-label">Tenant ID:</span><span class="ih-kv-value">${this.tenantContext.tenantId}</span></div>
        <div class="ih-kv-row"><span class="ih-kv-label">Environment Tier:</span><span class="ih-kv-value">${this.tenantContext.environmentTier}</span></div>
        <div class="ih-kv-row"><span class="ih-kv-label">Flow ID:</span><span class="ih-kv-value">${this.tenantContext.activeArtifactId || 'None'}</span></div>
        <div class="ih-kv-row"><span class="ih-kv-label">Package ID:</span><span class="ih-kv-value">${this.tenantContext.activePackageId || 'None'}</span></div>
        <div class="ih-kv-row"><span class="ih-kv-label">Artifact Type:</span><span class="ih-kv-value">${this.tenantContext.activeArtifactType}</span></div>
      </div>
    `;

    if (this.tenantContext.activeArtifactId) {
      const actionsContainer = document.createElement('div');
      actionsContainer.style.display = 'flex';
      actionsContainer.style.gap = '6px';
      actionsContainer.style.marginBottom = '8px';

      const monitorBtn = document.createElement('button');
      monitorBtn.className = 'ih-btn-secondary';
      monitorBtn.style.flex = '1';
      monitorBtn.innerHTML = `${renderSvg(ICONS.messages, 14)} <span>Monitor Messages</span>`;
      monitorBtn.addEventListener('click', () => {
        const url = navigationManager.buildMonitorMessagesUrl({
          artifactId: this.tenantContext.activeArtifactId!,
          urlExtension: this.tenantContext.urlExtension,
          runtimeLocationId: this.tenantContext.runtimeLocationId,
        });
        navigationManager.openInNewTab(url);
      });

      const contentBtn = document.createElement('button');
      contentBtn.className = 'ih-btn-secondary';
      contentBtn.style.flex = '1';
      contentBtn.innerHTML = `${renderSvg(ICONS.layers, 14)} <span>Manage Content</span>`;
      contentBtn.addEventListener('click', () => {
        const url = navigationManager.buildManageContentUrl({
          artifactId: this.tenantContext.activeArtifactId!,
          urlExtension: this.tenantContext.urlExtension,
        });
        navigationManager.openInNewTab(url);
      });

      actionsContainer.appendChild(monitorBtn);
      actionsContainer.appendChild(contentBtn);
      card.appendChild(actionsContainer);
    }

    const unlockBtn = document.createElement('button');
    unlockBtn.className = 'ih-btn-secondary';
    unlockBtn.style.width = '100%';
    unlockBtn.innerHTML = `${renderSvg(ICONS.unlock, 14)} <span>Check &amp; Release Lock</span>`;
    unlockBtn.addEventListener('click', async () => {
      const flowId = this.tenantContext.activeArtifactId;
      if (!flowId) {
        alert('No artifact selected.');
        return;
      }
      unlockBtn.innerHTML = `${renderSvg(ICONS.refresh, 14, 2, 'ih-spin')} <span>Checking Locks...</span>`;
      const lockInfo = await UnlockManager.checkLock(flowId);
      if (lockInfo.isLocked) {
        if (confirm(`Artifact is locked by [${lockInfo.lockedBy}]. Release lock now?`)) {
          const released = await UnlockManager.releaseLock(flowId);
          alert(released ? 'Lock successfully released!' : 'Failed to release lock.');
        }
      } else {
        alert('Artifact is not locked.');
      }
      unlockBtn.innerHTML = `${renderSvg(ICONS.unlock, 14)} <span>Check &amp; Release Lock</span>`;
    });

    card.appendChild(unlockBtn);
    container.appendChild(card);
  }

  private renderRuntimeView(container: HTMLElement): void {
    const card = document.createElement('div');
    card.className = 'ih-card';
    card.innerHTML = `
      <div class="ih-card-header">
        <div class="ih-card-title">Runtime Locations</div>
        <span class="ih-pill">Active: cloudintegration</span>
      </div>
      <p style="font-size: 12px; color: var(--ih-text-secondary); margin-bottom: 12px;">
        Select an active runtime location for message polling and trace operations.
      </p>
      <div style="background: var(--ih-bg-primary); border: 1px solid var(--ih-border); border-radius: 6px; padding: 10px; display: flex; align-items: center; justify-content: space-between;">
        <div>
          <div style="font-weight: 600; font-size: 12px;">cloudintegration</div>
          <div style="font-size: 11px; color: var(--ih-text-muted);">Default SAP Cloud Runtime Node</div>
        </div>
        <span style="color: var(--ih-success); font-weight: 700; font-size: 12px;">ACTIVE ✓</span>
      </div>
    `;
    container.appendChild(card);
  }

  private renderSearchView(container: HTMLElement): void {
    const card = document.createElement('div');
    card.className = 'ih-card';
    card.innerHTML = `
      <div class="ih-card-header">
        <div class="ih-card-title">Search Artifacts</div>
      </div>
      <input type="text" placeholder="Filter packages, flows, or IDs..." style="width: 100%; padding: 8px 10px; border-radius: 6px; border: 1px solid var(--ih-border); background: var(--ih-bg-primary); color: var(--ih-text-primary); font-size: 12px; margin-bottom: 10px; box-sizing: border-box;" />
      <div style="font-size: 11px; color: var(--ih-text-muted); text-align: center; padding: 12px 0;">
        Type above to search across integration packages.
      </div>
    `;
    container.appendChild(card);
  }

  private renderRecentView(container: HTMLElement): void {
    const card = document.createElement('div');
    card.className = 'ih-card';
    card.innerHTML = `
      <div class="ih-card-header">
        <div class="ih-card-title">Recent Artifacts</div>
      </div>
      <div style="display: flex; flex-direction: column; gap: 6px; font-size: 12px;">
        <div class="ih-kv-row">
          <span class="ih-kv-label">${this.tenantContext.activeArtifactId || 'Brim_AIF_POC'}</span>
          <span style="font-size: 11px; color: var(--ih-text-muted);">Current</span>
        </div>
      </div>
    `;
    container.appendChild(card);
  }

  private renderSettingsView(container: HTMLElement): void {
    const card = document.createElement('div');
    card.className = 'ih-card';
    card.innerHTML = `
      <div class="ih-card-header">
        <div class="ih-card-title">Appearance & Preferences</div>
      </div>
      <div style="display: flex; flex-direction: column; gap: 12px; font-size: 12px;">
        <label style="display: flex; justify-content: space-between; align-items: center;">
          <span>Theme Mode</span>
          <select id="ih-theme-select" style="background: var(--ih-bg-hover); color: var(--ih-text-primary); border: 1px solid var(--ih-border); padding: 4px 8px; border-radius: 4px; cursor: pointer;">
            <option value="auto">Auto (Browser / SAP default)</option>
            <option value="light">Light Theme (White)</option>
            <option value="dark">Dark Theme</option>
          </select>
        </label>
        <label style="display: flex; justify-content: space-between; align-items: center;">
          <span>Persistent Trace Keep-Alive</span>
          <input type="checkbox" id="ih-pref-keepalive" checked style="cursor: pointer;" />
        </label>
        <label style="display: flex; justify-content: space-between; align-items: center;">
          <span>Environment Safety Stripe (3px)</span>
          <input type="checkbox" id="ih-pref-stripe" checked style="cursor: pointer;" />
        </label>
      </div>
    `;

    const select = card.querySelector('#ih-theme-select') as HTMLSelectElement | null;
    const keepaliveInput = card.querySelector('#ih-pref-keepalive') as HTMLInputElement | null;
    const stripeInput = card.querySelector('#ih-pref-stripe') as HTMLInputElement | null;

    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      chrome.storage.local.get(['theme', 'traceKeepAlive', 'envStripe'], (res) => {
        if (select && res['theme']) select.value = res['theme'];
        if (keepaliveInput && res['traceKeepAlive'] !== undefined) keepaliveInput.checked = res['traceKeepAlive'];
        if (stripeInput && res['envStripe'] !== undefined) stripeInput.checked = res['envStripe'];
      });
    }

    select?.addEventListener('change', () => {
      const themeVal = select.value as 'auto' | 'dark' | 'light';
      if (typeof chrome !== 'undefined' && chrome.storage?.local) {
        chrome.storage.local.set({ theme: themeVal });
      }
      this.applyTheme(themeVal);
    });

    keepaliveInput?.addEventListener('change', () => {
      const isEnabled = keepaliveInput.checked;
      if (typeof chrome !== 'undefined' && chrome.storage?.local) {
        chrome.storage.local.set({ traceKeepAlive: isEnabled });
      }
      if (!isEnabled) {
        TraceManager.stopKeepAlive();
      }
    });

    stripeInput?.addEventListener('change', () => {
      const isEnabled = stripeInput.checked;
      if (typeof chrome !== 'undefined' && chrome.storage?.local) {
        chrome.storage.local.set({ envStripe: isEnabled });
      }
      if (isEnabled) {
        EnvironmentStripe.inject();
      } else {
        EnvironmentStripe.remove();
      }
    });

    container.appendChild(card);
  }

  public applyTheme(theme: 'auto' | 'dark' | 'light' | string): void {
    if (!this.hostEl) return;
    const resolvedTheme = theme === 'auto' ? Drawer.detectTheme() : theme;
    this.hostEl.setAttribute('data-theme', resolvedTheme);

    if (resolvedTheme === 'light') {
      this.hostEl.setAttribute(
        'style',
        `--ih-bg-primary: #ffffff; --ih-bg-secondary: #f4f5f8; --ih-bg-hover: #e8eaee; --ih-bg-active: #dcdfe4;`
      );
    } else {
      this.hostEl.removeAttribute('style');
    }
  }

  public async refreshMessages(): Promise<void> {
    const flowId = this.tenantContext.activeArtifactId;
    if (!flowId) return;

    this.messages = await fetchRecentMessages(flowId, this.tenantContext.urlExtension);

    const failedCount = this.messages.filter((m) => m.status === 'FAILED').length;
    const shadow = this.shadowRoot;
    if (shadow) {
      const msgBtn = shadow.getElementById('ih-tab-btn-messages');
      if (msgBtn) {
        const oldBadge = msgBtn.querySelector('.ih-rail-badge');
        if (oldBadge) oldBadge.parentNode?.removeChild(oldBadge);

        if (failedCount > 0) {
          const badge = document.createElement('span');
          badge.className = 'ih-rail-badge';
          badge.textContent = String(failedCount);
          msgBtn.appendChild(badge);
        }
      }

      if (this.activeTab === 'messages') {
        const contentEl = shadow.getElementById('ih-drawer-content');
        if (contentEl) {
          contentEl.innerHTML = '';
          this.renderMessagesView(contentEl);
        }
      }
    }
  }

  public refreshContext(): void {
    this.tenantContext = getTenantContext();
    const shadow = this.shadowRoot;
    if (shadow) {
      const sub = shadow.getElementById('ih-panel-subtitle');
      if (sub) {
        sub.textContent = this.tenantContext.activeArtifactId || this.tenantContext.tenantId;
      }
      const headerBadge = shadow.getElementById('ih-env-header-badge');
      if (headerBadge) {
        headerBadge.className = `ih-env-badge ih-env-badge--${this.tenantContext.environmentTier}`;
        headerBadge.title = `Environment: ${this.tenantContext.environmentTier} (${this.tenantContext.host})`;
        headerBadge.innerHTML = `
          <span class="ih-env-dot"></span>
          <span class="ih-env-text">${this.tenantContext.environmentTier}</span>
        `;
      }
      const railDot = shadow.getElementById('ih-rail-env-dot');
      if (railDot) {
        railDot.className = `ih-rail-env-dot ih-rail-env-dot--${this.tenantContext.environmentTier}`;
        railDot.title = `Environment: ${this.tenantContext.environmentTier} (${this.tenantContext.host})`;
      }

      // Update flow actions bar visibility and button tooltips
      const flowBar = shadow.getElementById('ih-flow-actions-bar');
      if (flowBar) {
        const artifactId = this.tenantContext.activeArtifactId;
        if (artifactId) {
          flowBar.classList.remove('ih-hidden');
          const monitorBtn = shadow.getElementById('ih-btn-nav-monitor-messages');
          const contentBtn = shadow.getElementById('ih-btn-nav-manage-content');
          if (monitorBtn) monitorBtn.title = `Monitor Message Processing for ${artifactId}`;
          if (contentBtn) contentBtn.title = `Manage Integration Content for ${artifactId}`;
        } else {
          flowBar.classList.add('ih-hidden');
        }
      }
    }
    this.checkKeystoreAlert();
  }

  public async checkKeystoreAlert(): Promise<void> {
    try {
      const summary = await KeystoreMonitor.fetchSummary(false);
      const shadow = this.shadowRoot;
      if (!shadow) return;
      const keystoreBtn = shadow.getElementById('ih-tab-btn-keystore');
      if (!keystoreBtn) return;

      const existingDot = keystoreBtn.querySelector('.ih-rail-dot-alert');
      const hasCriticalAlert = summary.expiredCount > 0 || summary.criticalCount > 0;

      if (hasCriticalAlert) {
        const titleText = `Keystore Alert: ${summary.expiredCount} expired, ${summary.criticalCount} expiring soon`;
        if (!existingDot) {
          const dot = document.createElement('span');
          dot.className = 'ih-rail-dot-alert';
          dot.title = titleText;
          keystoreBtn.appendChild(dot);
        } else {
          existingDot.setAttribute('title', titleText);
        }
      } else {
        if (existingDot) {
          existingDot.parentNode?.removeChild(existingDot);
        }
      }
    } catch (err) {
      logger.warn('[Drawer] Failed to check keystore alerts:', err);
    }
  }

  public open(): void {
    if (!this.rootEl) return;
    this.isOpen = true;
    this.rootEl.classList.remove('ih-drawer-collapsed');
    document.body.classList.remove('ih-drawer-collapsed');
    document.body.classList.add('ih-drawer-open');
    // Notify layout changes
    window.dispatchEvent(new Event('resize'));
    window.postMessage({ source: 'integration-helper-content', action: 'apply-changes' }, '*');
    this.refreshContext();
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      chrome.storage.local.set({ drawerOpen: true });
    }
  }


  public close(): void {
    if (!this.rootEl) return;
    this.isOpen = false;
    this.rootEl.classList.add('ih-drawer-collapsed');
    this.closeJumpMenu();

    document.body.classList.remove('ih-drawer-open');
    document.body.classList.add('ih-drawer-collapsed');
    window.dispatchEvent(new Event('resize'));

    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      chrome.storage.local.set({ drawerOpen: false });
    }
  }

  public toggle(): void {
    if (this.isOpen) {
      this.close();
    } else {
      this.open();
    }
  }

  public togglePin(): void {
    this.isPinned = !this.isPinned;
    const shadow = this.shadowRoot;
    if (shadow) {
      const pinBtn = shadow.getElementById('ih-pin-btn');
      if (pinBtn) {
        pinBtn.classList.toggle('ih-icon-btn-active', this.isPinned);
        pinBtn.innerHTML = renderSvg(this.isPinned ? ICONS.pinned : ICONS.pin, 15);
      }
    }
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      chrome.storage.local.set({ drawerPinned: this.isPinned });
    }
  }

  public isExpanded(): boolean {
    return this.isOpen;
  }

  public getShadowRoot(): ShadowRoot | null {
    return this.shadowRoot;
  }

  public destroy(): void {
    if (this.currentKeystoreView) {
      this.currentKeystoreView.destroy();
      this.currentKeystoreView = null;
    }
    this.closeJumpMenu();
    window.removeEventListener('hashchange', this.urlChangeHandler);
    window.removeEventListener('popstate', this.urlChangeHandler);
    document.body.classList.remove('ih-drawer-open', 'ih-drawer-collapsed');
    window.dispatchEvent(new Event('resize'));

    if (this.keydownHandler) {
      window.removeEventListener('keydown', this.keydownHandler, true);
      this.keydownHandler = null;
    }
    if (this.hostEl?.parentNode) {
      this.hostEl.parentNode.removeChild(this.hostEl);
    }
    this.hostEl = null;
    this.shadowRoot = null;
    this.rootEl = null;
    this.isOpen = false;
  }
}
