/**
 * Messages Tab (CPI Helper inspired).
 * Displays deployed artifact state, Trace mode toggle, Performance stats toggle,
 * grouped recent messages (for active artifact OR tenant-wide fallback),
 * inline error/custom-header expansion, MessageLogsModal, and Inline Trace badges.
 */

import { navigationManager } from '../../../common/navigation';
import { logger } from '../../../common/logger';
import { storageGet } from '../../../platform/chromeAdapter';
import {
  fetchMessageDetails,
  fetchMessageRunId,
  fetchMessagesFiltered,
  fetchRecentMessages,
  fetchRunSteps,
  getDefaultLogStartIso,
  type CpiMessageDetails,
  type CpiMessageItem,
} from '../../cpi/messages';
import {
  fetchIFlowTopologyFromWorkspace,
  fetchRuntimeArtifactInfo,
  getHostCustomization,
  type RuntimeArtifactInfo,
} from '../../cpi/tenant';
import { TraceBadgeManager } from '../../cpi/traceBadges';
import { TraceManager } from '../../cpi/traceManager';
import { clearAndAppend, createSvgIcon, el } from '../dom';
import { loadMessageLogsModalModule } from '../../../platform/lazyChunks';
import { pluginRegistry, type ActiveMessageSidebarContentEntry } from '../../../plugins/registry';
import type { CpiHelperCompatiblePlugin } from '../../../plugins/types';
import type { DrawerTabContext } from './types';

function lookupErrorExplanation(message: string): string | null {
  if (/unable to find valid certification path to requested target/i.test(message)) {
    return 'TLS certificate for the target HTTPS host is probably missing from Tenant Keystore.';
  }
  if (/401\s*Unauthorized|403\s*Forbidden/i.test(message)) {
    return 'Check credential / user role permissions on the target endpoint or security material.';
  }
  if (/UnknownHostException|Connection refused|timed out/i.test(message)) {
    return 'Target host could not be reached from the SAP CPI tenant or Cloud Connector.';
  }
  return null;
}

export class MessagesTab {
  private container: HTMLElement | null = null;
  private messages: CpiMessageItem[] = [];
  private runtimeInfo: RuntimeArtifactInfo | null = null;
  private expandedGuid: string | null = null;
  private expandedDetailsCache = new Map<
    string,
    { details: CpiMessageDetails | null; errors: string[] }
  >();
  private sidebarContentEntries: ActiveMessageSidebarContentEntry[] = [];
  private rowPluginsMap = new Map<string, CpiHelperCompatiblePlugin[]>();
  private activeRowPluginToggles = new Set<string>();
  private perfStatsEnabled = false;
  private statusFilter: string = 'all';
  private loading = false;
  private refreshTimer: number | null = null;
  private abortController: AbortController | null = null;

  constructor(private readonly host: DrawerTabContext) {}

  public mount(target: HTMLElement): void {
    this.container = target;
    void this.refresh(true);
    this.startAutoRefresh();
  }

  public onHide(): void {
    this.stopAutoRefresh();
    this.abortController?.abort();
    this.abortController = null;
  }

  public destroy(): void {
    this.onHide();
    this.expandedDetailsCache.clear();
    this.container = null;
  }

  private startAutoRefresh(): void {
    this.stopAutoRefresh();
    this.refreshTimer = window.setInterval(async () => {
      if (!this.container || !this.container.isConnected) return;
      const prefs = await storageGet<{ autoRefreshMessageSidebar?: boolean }>('sync', [
        'autoRefreshMessageSidebar',
      ]);
      if (prefs.autoRefreshMessageSidebar === false) return;
      await this.refresh(false);
    }, 6000);
  }

  private stopAutoRefresh(): void {
    if (this.refreshTimer !== null) {
      clearInterval(this.refreshTimer);
      this.refreshTimer = null;
    }
  }

  public async refresh(showSpinner = false): Promise<void> {
    if (!this.container) return;
    this.abortController?.abort();
    const abort = new AbortController();
    this.abortController = abort;

    const ctx = this.host.getTenantContext();
    const isFlow = Boolean(ctx.activeArtifactId) && ctx.activeArtifactType !== 'Package';

    if (showSpinner) {
      this.loading = true;
      this.render();
    }

    try {
      const cust = await getHostCustomization(ctx.host).catch(() => ({ maxcount: 20, count: 10 }));
      const top = Math.max(5, Math.min(50, cust.count || cust.maxcount || 20));
      const logStartAfter = getDefaultLogStartIso();

      const [rtInfo, msgs] = await Promise.all([
        isFlow && ctx.activeArtifactId
          ? fetchRuntimeArtifactInfo(ctx.activeArtifactId, ctx.runtimeLocationId, ctx.urlExtension).catch(
              () => null
            )
          : Promise.resolve(null),
        isFlow && ctx.activeArtifactId
          ? fetchRecentMessages(
              ctx.activeArtifactId,
              ctx.urlExtension,
              top,
              ctx.runtimePathExtension,
              logStartAfter
            ).catch(() => [])
          : fetchMessagesFiltered({
              status: this.statusFilter,
              top,
              logStartAfter,
              ctx: {
                urlExtension: ctx.urlExtension,
                runtimePathExtension: ctx.runtimePathExtension,
                signal: abort.signal,
              },
            }).catch(() => []),
      ]);

      if (abort.signal.aborted) return;

      this.runtimeInfo = rtInfo;
      this.messages =
        this.statusFilter === 'all'
          ? msgs
          : msgs.filter((m) => m.status.toUpperCase() === this.statusFilter);
      this.loading = false;

      if (isFlow && ctx.activeArtifactId) {
        await TraceManager.syncStatusFromStorage(ctx.activeArtifactId, ctx.runtimeLocationId);
      }

      const extras = {
        currentIflowName: this.runtimeInfo?.name || ctx.activeArtifactId,
        refreshMessages: () => void this.refresh(false),
      };
      this.sidebarContentEntries = await pluginRegistry
        .getActiveMessageSidebarContents(ctx, extras)
        .catch(() => []);
      this.rowPluginsMap.clear();
      await Promise.all(
        this.messages.slice(0, 20).map(async (m) => {
          const runInfo = m as unknown as Record<string, unknown>;
          const rowPlugins = await pluginRegistry
            .getActiveMessageSidebarButtons(ctx, runInfo, extras)
            .catch(() => []);
          if (rowPlugins.length > 0) this.rowPluginsMap.set(m.messageGuid, rowPlugins);
        })
      );

      this.render();
    } catch (err) {
      if (!abort.signal.aborted) {
        logger.warn('[MessagesTab] refresh failed:', err);
        this.loading = false;
        this.render();
      }
    }
  }

  private async toggleTraceLevel(): Promise<void> {
    const ctx = this.host.getTenantContext();
    if (!ctx.activeArtifactId) return;

    const nextLevel = TraceManager.getStatus() ? 'INFO' : 'TRACE';
    const ok = await TraceManager.setLogLevel(
      ctx.activeArtifactId,
      nextLevel,
      ctx.urlExtension,
      ctx.runtimeLocationId
    );
    if (ok) {
      this.host.showToast(
        nextLevel === 'TRACE' ? 'TRACE level enabled (active for ~10m).' : 'Reverted log level to INFO.',
        ctx.activeArtifactId,
        nextLevel === 'TRACE' ? 'success' : 'info'
      );
    } else {
      this.host.showToast('Failed to change log level. Check artifact deployment & permissions.', 'Trace Error', 'error');
    }
    this.render();
  }

  private async toggleInlineTrace(msg: CpiMessageItem): Promise<void> {
    if (TraceBadgeManager.getActiveMessageGuid() === msg.messageGuid) {
      TraceBadgeManager.hideInlineTrace();
      this.render();
      return;
    }

    const ctx = this.host.getTenantContext();
    const topology =
      ctx.activeArtifactId && ctx.activePackageId
        ? await fetchIFlowTopologyFromWorkspace(ctx.activeArtifactId, ctx.activePackageId, ctx.urlExtension).catch(
            () => null
          )
        : null;

    const ok = await TraceBadgeManager.showInlineTrace(msg.messageGuid, msg.flowName, {
      urlExtension: ctx.urlExtension,
      runtimePathExtension: ctx.runtimePathExtension,
      topology,
      performanceStats: this.perfStatsEnabled,
    });

    if (!ok) {
      this.host.showToast(
        'Inline trace unavailable for this message (requires active TRACE log < 1h and diagram open).',
        'Inline Trace',
        'warning'
      );
    }
    this.render();
  }

  private async toggleExpandedDetails(msg: CpiMessageItem): Promise<void> {
    if (this.expandedGuid === msg.messageGuid) {
      this.expandedGuid = null;
      this.render();
      return;
    }

    this.expandedGuid = msg.messageGuid;
    this.render();

    if (this.expandedDetailsCache.has(msg.messageGuid)) return;

    const ctx = this.host.getTenantContext();
    const queryCtx = {
      urlExtension: ctx.urlExtension,
      runtimePathExtension: ctx.runtimePathExtension,
    };

    try {
      const [details, runId] = await Promise.all([
        fetchMessageDetails(msg.messageGuid, queryCtx).catch(() => null),
        fetchMessageRunId(msg.messageGuid, ctx.urlExtension, ctx.runtimePathExtension).catch(() => null),
      ]);

      const errors: string[] = [];
      if (runId) {
        const steps = await fetchRunSteps(runId, ctx.urlExtension, ctx.runtimePathExtension).catch(() => []);
        for (const s of steps) {
          if (typeof s.Error === 'string' && s.Error.trim()) {
            const explain = lookupErrorExplanation(s.Error);
            errors.push(explain ? `${s.Error}\nPossible cause: ${explain}` : s.Error);
          }
        }
      }

      this.expandedDetailsCache.set(msg.messageGuid, { details, errors });
      this.render();
    } catch (err) {
      logger.debug('[MessagesTab] details expand failed:', err);
    }
  }

  public render(): void {
    if (!this.container) return;

    const ctx = this.host.getTenantContext();
    const isFlow = Boolean(ctx.activeArtifactId) && ctx.activeArtifactType !== 'Package';
    const traceActive = TraceManager.getStatus();
    const activeInlineGuid = TraceBadgeManager.getActiveMessageGuid();

    // Header Card
    const deployState = this.runtimeInfo?.deployState || (isFlow ? 'UNKNOWN' : 'TENANT VIEW');
    const deployBadgeClass =
      deployState === 'STARTED'
        ? 'ih-deploy-badge ih-deploy-badge--started'
        : deployState === 'ERROR' || deployState === 'FAILED'
          ? 'ih-deploy-badge ih-deploy-badge--error'
          : 'ih-deploy-badge ih-deploy-badge--undeployed';

    const reloadBtn = el('button', {
      type: 'button',
      className: 'ih-action-icon-btn',
      title: 'Reload messages',
    }, createSvgIcon('refresh', 13, 2, this.loading ? 'ih-spin' : ''));
    reloadBtn.addEventListener('click', () => void this.refresh(true));

    const openGlobalLogsBtn = el('button', {
      type: 'button',
      className: 'ih-action-icon-btn',
      title: 'Open Message Logs Explorer',
    }, createSvgIcon('logs', 13));
    openGlobalLogsBtn.addEventListener('click', () => {
      void loadMessageLogsModalModule().then(({ MessageLogsModal }) =>
        MessageLogsModal.open({
          flowId: isFlow ? ctx.activeArtifactId || undefined : undefined,
          urlExtension: ctx.urlExtension,
          runtimePathExtension: ctx.runtimePathExtension,
          theme: this.host.getTheme(),
          onInspectTrace: isFlow
            ? (guid) => {
                const target = this.messages.find((m) => m.messageGuid === guid) || {
                  messageGuid: guid,
                  status: 'COMPLETED',
                  logStart: '',
                  logEnd: '',
                  dateStr: '',
                  timeStr: '',
                  rawTimestamp: Date.now(),
                  logLevel: 'TRACE',
                  flowName: ctx.activeArtifactId || '',
                };
                void this.toggleInlineTrace(target);
              }
            : undefined,
        })
      );
    });

    const headerCard = el(
      'div',
      { className: 'ih-messages-header' },
      el(
        'div',
        { className: 'ih-messages-meta' },
        el('span', {
          textContent: isFlow ? `Flow: ${ctx.activeArtifactId}` : 'Tenant Recent Messages',
          style: 'font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;',
          title: ctx.activeArtifactId || 'Tenant-wide view',
        }),
        el('div', { style: 'display:flex; gap:4px; align-items:center;' }, openGlobalLogsBtn, reloadBtn)
      ),
      el(
        'div',
        { className: 'ih-messages-status-row' },
        el('span', { className: deployBadgeClass, textContent: deployState }),
        el('span', {
          className: 'ih-pill',
          textContent: this.runtimeInfo?.version ? `v${this.runtimeInfo.version}` : ctx.runtimeLocationId,
        })
      )
    );

    const nodes: HTMLElement[] = [headerCard];

    // Trace + Perf bar when inside an iFlow
    if (isFlow) {
      const traceBtn = el('button', {
        type: 'button',
        className: `ih-trace-toggle-btn${traceActive ? ' ih-active' : ''}`,
        textContent: traceActive ? 'TRACE: ON (Active)' : 'Enable TRACE',
        title: 'Toggle TRACE log level on runtime artifact',
      });
      traceBtn.addEventListener('click', () => void this.toggleTraceLevel());

      const perfBtn = el('button', {
        type: 'button',
        className: `ih-btn-secondary${this.perfStatsEnabled ? ' ih-btn-primary' : ''}`,
        textContent: 'Perf',
        title: 'Color BPMN steps by relative execution duration when showing inline trace',
      });
      perfBtn.addEventListener('click', () => {
        this.perfStatsEnabled = !this.perfStatsEnabled;
        this.render();
      });

      nodes.push(el('div', { className: 'ih-trace-bar' }, traceBtn, perfBtn));
    }

    // Status filter strip
    const filterSelect = el('select', { className: 'ih-select', style: 'margin-bottom: 8px;' }) as HTMLSelectElement;
    for (const s of ['all', 'FAILED', 'COMPLETED', 'RETRY', 'ESCALATED', 'PROCESSING']) {
      const opt = el('option', {
        value: s,
        textContent: s === 'all' ? 'Filter: All Statuses' : `Status: ${s}`,
      }) as HTMLOptionElement;
      if (this.statusFilter === s) opt.selected = true;
      filterSelect.appendChild(opt);
    }
    filterSelect.addEventListener('change', () => {
      this.statusFilter = filterSelect.value;
      void this.refresh(true);
    });
    nodes.push(filterSelect);

    // Message List
    if (this.loading && this.messages.length === 0) {
      nodes.push(el('div', { className: 'ih-empty-state', textContent: 'Loading messages...' }));
      clearAndAppend(this.container, ...nodes);
      return;
    }

    if (this.messages.length === 0) {
      nodes.push(
        el('div', {
          className: 'ih-empty-state',
          textContent: isFlow ? 'No messages found for this artifact.' : 'No recent tenant messages found.',
        })
      );
      clearAndAppend(this.container, ...nodes);
      return;
    }

    let lastDate = '';
    for (const msg of this.messages) {
      if (msg.dateStr && msg.dateStr !== lastDate) {
        lastDate = msg.dateStr;
        nodes.push(el('div', { className: 'ih-date-separator', textContent: lastDate }));
      }

      const statusCls =
        msg.status === 'COMPLETED'
          ? 'ih-status-ok'
          : msg.status === 'FAILED' || msg.status === 'ESCALATED'
            ? 'ih-status-err'
            : 'ih-status-warn';

      const mainBtn = el(
        'button',
        {
          type: 'button',
          className: 'ih-msg-row-btn',
          title: `${msg.status} (${msg.logLevel}) - ${msg.flowName}\n${msg.messageGuid}`,
        },
        el('span', { className: statusCls, textContent: '●' }),
        el('span', { textContent: msg.timeStr || msg.logEnd }),
        msg.logLevel === 'TRACE' ? el('span', { className: 'ih-pill', textContent: 'T' }) : null,
        !isFlow && msg.flowName
          ? el('span', {
              textContent: msg.flowName,
              style: 'max-width: 110px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;',
            })
          : null
      );
      mainBtn.addEventListener('click', () => void this.toggleExpandedDetails(msg));

      const logsBtn = el('button', {
        type: 'button',
        className: 'ih-action-icon-btn',
        title: 'Message Logs & Payloads',
        textContent: 'L',
      });
      logsBtn.addEventListener('click', () => {
        void loadMessageLogsModalModule().then(({ MessageLogsModal }) =>
          MessageLogsModal.open({
            flowId: msg.flowName || ctx.activeArtifactId || undefined,
            initialMessageGuid: msg.messageGuid,
            urlExtension: ctx.urlExtension,
            runtimePathExtension: ctx.runtimePathExtension,
            theme: this.host.getTheme(),
            onInspectTrace: isFlow ? () => void this.toggleInlineTrace(msg) : undefined,
          })
        );
      });

      const monitorBtn = el('button', {
        type: 'button',
        className: 'ih-action-icon-btn',
        title: 'Open in SAP CPI Monitor',
        textContent: 'M',
      });
      monitorBtn.addEventListener('click', () => {
        const url =
          msg.alternateWebLink ||
          navigationManager.buildMonitorMessagesUrl({
            artifactId: msg.flowName || ctx.activeArtifactId || '',
            urlExtension: ctx.urlExtension,
            runtimeLocationId: ctx.runtimeLocationId,
          });
        this.host.navigateInApp(url);
      });

      const copyGuidBtn = el('button', {
        type: 'button',
        className: 'ih-action-icon-btn',
        title: `Copy Message GUID (${msg.messageGuid})`,
        textContent: 'C',
      });
      copyGuidBtn.addEventListener('click', () => {
        if (navigator.clipboard?.writeText) {
          void navigator.clipboard.writeText(msg.messageGuid).then(
            () => this.host.showToast('Message GUID copied to clipboard.', msg.messageGuid, 'success'),
            () => this.host.showToast('Failed to copy Message GUID.', 'Clipboard', 'warning')
          );
        } else {
          this.host.showToast(msg.messageGuid, 'Message GUID', 'info');
        }
      });

      const actions = el('div', { className: 'ih-msg-actions' }, logsBtn, monitorBtn, copyGuidBtn);

      if (isFlow) {
        const isInlineActive = activeInlineGuid === msg.messageGuid;
        const traceRunBtn = el('button', {
          type: 'button',
          className: `ih-action-icon-btn${isInlineActive ? ' ih-inline-trace-active' : ''}`,
          title: isInlineActive ? 'Hide Inline Trace' : 'Show Inline Trace on BPMN Canvas',
          textContent: 'I',
        });
        traceRunBtn.addEventListener('click', () => void this.toggleInlineTrace(msg));
        actions.appendChild(traceRunBtn);
      }

      const rowPlugins = this.rowPluginsMap.get(msg.messageGuid) || [];
      for (const p of rowPlugins) {
        const toggleKey = `${p.id}:${msg.messageGuid}`;
        const pActive = this.activeRowPluginToggles.has(toggleKey);
        const label = p.messageSidebarButton?.icon?.text?.slice(0, 3) || p.name.slice(0, 2);
        const pBtn = el('button', {
          type: 'button',
          className: `ih-action-icon-btn${pActive ? ' ih-inline-trace-active' : ''}`,
          title: p.messageSidebarButton?.title || p.name,
          textContent: label,
        });
        pBtn.addEventListener('click', () => {
          const next = !this.activeRowPluginToggles.has(toggleKey);
          if (next) this.activeRowPluginToggles.add(toggleKey);
          else this.activeRowPluginToggles.delete(toggleKey);
          void pluginRegistry.runMessageSidebarButton(
            p,
            ctx,
            msg as unknown as Record<string, unknown>,
            next,
            { currentIflowName: this.runtimeInfo?.name || ctx.activeArtifactId, refreshMessages: () => void this.refresh(false) }
          );
          this.render();
        });
        actions.appendChild(pBtn);
      }

      nodes.push(el('div', { className: 'ih-msg-row' }, mainBtn, actions));

      // Expanded inline error / headers card
      if (this.expandedGuid === msg.messageGuid) {
        const cached = this.expandedDetailsCache.get(msg.messageGuid);
        const box = el('div', { className: 'ih-msg-details-box' });
        if (!cached) {
          box.textContent = 'Loading message details...';
        } else {
          const d = cached.details;
          box.appendChild(el('div', { textContent: `Status: ${d?.status || msg.status} | Level: ${d?.logLevel || msg.logLevel}` }));
          if (d?.customStatus) {
            box.appendChild(el('div', { textContent: `CustomStatus: ${d.customStatus}` }));
          }
          box.appendChild(el('div', { textContent: `GUID: ${msg.messageGuid}`, style: 'word-break: break-all; color: var(--ih-text-muted);' }));
          if (cached.errors.length > 0) {
            for (const errText of cached.errors) {
              box.appendChild(
                el('div', {
                  className: 'ih-status-err',
                  style: 'margin-top: 6px; white-space: pre-wrap; word-break: break-word;',
                  textContent: errText,
                })
              );
            }
          }
          if (d?.customHeaders && d.customHeaders.length > 0) {
            box.appendChild(
              el('div', {
                textContent: 'Custom Headers:',
                style: 'margin-top: 6px; font-weight: 700;',
              })
            );
            for (const ch of d.customHeaders.slice(0, 6)) {
              box.appendChild(
                el('div', {
                  textContent: `${ch.Name}: ${String(ch.Value ?? '').slice(0, 140)}`,
                  style: 'word-break: break-word;',
                })
              );
            }
          }
        }
        nodes.push(box);
      }
    }

    clearAndAppend(this.container, ...nodes);
    if (this.sidebarContentEntries.length > 0) {
      const slot = el('div', { className: 'ih-plugin-sidebar-slot', style: 'margin-top: 10px;' });
      for (const entry of this.sidebarContentEntries) {
        slot.appendChild(
          el(
            'div',
            { className: 'ih-card' },
            el('div', { className: 'ih-card-header' }, el('span', { className: 'ih-card-title', textContent: entry.title })),
            entry.node
          )
        );
      }
      this.container.appendChild(slot);
    }
  }
}
