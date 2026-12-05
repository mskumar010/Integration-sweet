/**
 * Shadow DOM Message Logs Modal (CPI Helper scripts/logs.js parity).
 * Two-pane log explorer:
 * - Left pane: filterable message list (Flow ID, Status, Date range)
 * - Right pane: Info + Custom Headers, Attachments (RunLogs), Persist MessageStore
 * Zero raw innerHTML with dynamic data; AbortController cancellation per fetch.
 */

import {
  fetchAttachmentBody,
  fetchMessageAttachments,
  fetchMessageDetails,
  fetchMessagesFiltered,
  fetchPersistEntryBody,
  fetchPersistEntryProperties,
  fetchPersistStoreEntries,
  type CpiAttachmentSummary,
  type CpiMessageDetails,
  type CpiMessageItem,
  type CpiPersistEntrySummary,
  type CpiQueryContext,
} from '../cpi/messages';
import { TraceModal } from './traceModal';
import { clearAndAppend, createSvgIcon, el } from './dom';
import { attachShadowStylesheet } from './shadowStyles';

export interface MessageLogsModalOptions {
  flowId?: string;
  initialMessageGuid?: string;
  urlExtension?: string;
  runtimePathExtension?: string;
  theme?: 'light' | 'dark';
  onInspectTrace?: (messageGuid: string) => void;
}

type LogsTabId = 'info' | 'attachments' | 'persist';

interface LoadedMessageData {
  guid: string;
  details: CpiMessageDetails | null;
  attachments: CpiAttachmentSummary[];
  persistEntries: CpiPersistEntrySummary[];
}

export class MessageLogsModal {
  private static activeInstance: MessageLogsModal | null = null;

  private hostEl: HTMLDivElement;
  private shadow: ShadowRoot;
  private dialogEl!: HTMLElement;
  private listEl!: HTMLElement;
  private detailHeaderBadge!: HTMLElement;
  private tabsBarEl!: HTMLElement;
  private detailBodyEl!: HTMLElement;

  private flowInput!: HTMLInputElement;
  private statusSelect!: HTMLSelectElement;
  private startInput!: HTMLInputElement;
  private endInput!: HTMLInputElement;

  private readonly lifecycleController = new AbortController();
  private listAbortController: AbortController | null = null;
  private detailAbortController: AbortController | null = null;
  private subFetchAbortController: AbortController | null = null;

  private messages: CpiMessageItem[] = [];
  private selectedGuid: string | null;
  private activeTab: LogsTabId = 'info';
  private loadedData: LoadedMessageData | null = null;
  private selectedAttachmentId: string | null = null;
  private selectedPersistId: string | null = null;

  private constructor(private readonly options: MessageLogsModalOptions) {
    this.selectedGuid = options.initialMessageGuid || null;

    this.hostEl = document.createElement('div');
    this.hostEl.id = 'ih-message-logs-modal-host';
    this.hostEl.setAttribute('data-theme', options.theme || 'light');
    this.shadow = this.hostEl.attachShadow({ mode: 'open' });
    attachShadowStylesheet(this.shadow, 'traceModal.css');

    this.buildShell();
    document.body.appendChild(this.hostEl);

    document.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape') this.close();
      },
      { signal: this.lifecycleController.signal }
    );

    void this.loadListAndInitialSelection();
  }

  public static open(options: MessageLogsModalOptions): MessageLogsModal {
    MessageLogsModal.closeActive();
    MessageLogsModal.activeInstance = new MessageLogsModal(options);
    return MessageLogsModal.activeInstance;
  }

  public static closeActive(): void {
    if (MessageLogsModal.activeInstance) {
      MessageLogsModal.activeInstance.close();
      MessageLogsModal.activeInstance = null;
    }
  }

  private getQueryContext(signal?: AbortSignal): CpiQueryContext {
    return {
      urlExtension: this.options.urlExtension,
      runtimePathExtension: this.options.runtimePathExtension,
      signal,
    };
  }

  private buildShell(): void {
    const closeBtn = el('button', {
      className: 'ih-modal-close-btn',
      title: 'Close (Esc)',
      type: 'button',
    }, createSvgIcon('close', 16));
    closeBtn.addEventListener('click', () => this.close());

    const fullscreenBtn = el('button', {
      className: 'ih-modal-close-btn',
      title: 'Toggle fullscreen',
      type: 'button',
      textContent: '⛶',
    });
    fullscreenBtn.addEventListener('click', () => {
      this.dialogEl.classList.toggle('ih-modal-fullscreen');
    });

    this.detailHeaderBadge = el('span', {
      className: 'ih-modal-step-badge',
      textContent: this.selectedGuid || this.options.flowId || 'All Flows',
    });

    const header = el(
      'div',
      { className: 'ih-modal-header' },
      el(
        'div',
        { className: 'ih-modal-title-area' },
        createSvgIcon('messages', 16),
        el('span', { className: 'ih-modal-title', textContent: 'Message Processing Logs' }),
        this.detailHeaderBadge
      ),
      el('div', { className: 'ih-modal-header-actions' }, fullscreenBtn, closeBtn)
    );

    // Filter bar
    this.flowInput = el('input', {
      className: 'ih-logs-input',
      type: 'text',
      placeholder: 'Flow ID (blank = all)',
      value: this.options.flowId || '',
      style: 'min-width: 190px; flex: 1;',
    }) as HTMLInputElement;

    this.statusSelect = el('select', { className: 'ih-logs-select', 'aria-label': 'Status filter' }) as HTMLSelectElement;
    for (const status of ['all', 'COMPLETED', 'FAILED', 'RETRY', 'PROCESSING', 'ESCALATED']) {
      this.statusSelect.appendChild(
        el('option', { value: status, textContent: status === 'all' ? 'All Statuses' : status })
      );
    }

    this.startInput = el('input', {
      className: 'ih-logs-input',
      type: 'datetime-local',
      title: 'Start time',
    }) as HTMLInputElement;
    this.endInput = el('input', {
      className: 'ih-logs-input',
      type: 'datetime-local',
      title: 'End time',
    }) as HTMLInputElement;

    const searchBtn = el('button', {
      className: 'ih-modal-btn ih-modal-btn-primary',
      type: 'button',
      textContent: 'Search',
    });
    searchBtn.addEventListener('click', () => void this.loadMessages());

    const clearFlowBtn = el('button', {
      className: 'ih-modal-btn',
      type: 'button',
      title: 'Clear flow filter to search tenant-wide',
      textContent: 'All Flows',
    });
    clearFlowBtn.addEventListener('click', () => {
      this.flowInput.value = '';
      void this.loadMessages();
    });

    const filtersBar = el(
      'div',
      { className: 'ih-logs-filters' },
      this.flowInput,
      this.statusSelect,
      this.startInput,
      this.endInput,
      searchBtn,
      clearFlowBtn
    );

    this.flowInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') void this.loadMessages();
    });

    // Split view
    this.listEl = el('div', { className: 'ih-logs-list' });
    this.tabsBarEl = el('div', { className: 'ih-modal-tabs-bar' });
    this.detailBodyEl = el('div', { className: 'ih-modal-body' });

    const detailPane = el('div', { className: 'ih-logs-detail' }, this.tabsBarEl, this.detailBodyEl);
    const split = el('div', { className: 'ih-logs-split' }, this.listEl, detailPane);

    this.dialogEl = el('div', { className: 'ih-modal-dialog ih-modal-fullscreen' }, header, filtersBar, split);
    const backdrop = el('div', { className: 'ih-modal-backdrop' }, this.dialogEl);
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) this.close();
    });

    this.shadow.appendChild(backdrop);
    this.renderTabsBar();
  }

  private async loadListAndInitialSelection(): Promise<void> {
    await Promise.all([
      this.loadMessages(),
      this.selectedGuid ? this.loadMessageDetails(this.selectedGuid) : Promise.resolve(),
    ]);
  }

  private async loadMessages(): Promise<void> {
    this.listAbortController?.abort();
    const abort = new AbortController();
    this.listAbortController = abort;

    clearAndAppend(
      this.listEl,
      el('div', { className: 'ih-modal-empty', textContent: 'Loading messages...' })
    );

    const startVal = this.startInput.value ? `${this.startInput.value}:00` : undefined;
    const endVal = this.endInput.value ? `${this.endInput.value}:59` : undefined;

    try {
      const items = await fetchMessagesFiltered({
        flowId: this.flowInput.value.trim() || undefined,
        status: this.statusSelect.value,
        top: 50,
        startIso: startVal,
        endIso: endVal,
        ctx: this.getQueryContext(abort.signal),
      });
      if (abort.signal.aborted) return;

      this.messages = items;
      this.renderList();

      if (!this.selectedGuid && items[0]) {
        void this.selectMessage(items[0].messageGuid);
      }
    } catch (err) {
      if (abort.signal.aborted) return;
      clearAndAppend(
        this.listEl,
        el('div', {
          className: 'ih-modal-error-box',
          textContent: err instanceof Error ? err.message : 'Failed to load message list.',
        })
      );
    }
  }

  private renderList(): void {
    if (this.messages.length === 0) {
      clearAndAppend(
        this.listEl,
        el('div', { className: 'ih-modal-empty', textContent: 'No matching messages.' })
      );
      return;
    }

    const nodes = this.messages.map((msg) => {
      const statusCls =
        msg.status === 'COMPLETED'
          ? 'ih-status-ok'
          : msg.status === 'FAILED' || msg.status === 'ESCALATED'
            ? 'ih-status-err'
            : 'ih-status-warn';
      const item = el(
        'div',
        {
          className: `ih-logs-item${msg.messageGuid === this.selectedGuid ? ' active' : ''}`,
          title: `${msg.flowName}\n${msg.messageGuid}`,
        },
        el(
          'div',
          { className: 'ih-logs-item-top' },
          el('span', { className: statusCls, textContent: `${msg.status} · ${msg.logLevel}` }),
          el('span', { textContent: `${msg.dateStr} ${msg.timeStr}` })
        ),
        el('div', { className: 'ih-logs-item-flow', textContent: msg.flowName || '(Unknown Flow)' }),
        el('div', { className: 'ih-logs-item-guid', textContent: msg.messageGuid })
      );
      item.addEventListener('click', () => void this.selectMessage(msg.messageGuid));
      return item;
    });

    clearAndAppend(this.listEl, ...nodes);
  }

  private async selectMessage(guid: string): Promise<void> {
    this.selectedGuid = guid;
    this.selectedAttachmentId = null;
    this.selectedPersistId = null;
    this.detailHeaderBadge.textContent = guid;
    this.renderList();
    await this.loadMessageDetails(guid);
  }

  private async loadMessageDetails(guid: string): Promise<void> {
    this.detailAbortController?.abort();
    this.subFetchAbortController?.abort();
    const abort = new AbortController();
    this.detailAbortController = abort;

    clearAndAppend(
      this.detailBodyEl,
      el('div', { className: 'ih-modal-empty', textContent: `Loading logs for ${guid}...` })
    );

    const ctx = this.getQueryContext(abort.signal);

    try {
      const [details, attachments, persistEntries] = await Promise.all([
        fetchMessageDetails(guid, ctx).catch(() => null),
        fetchMessageAttachments(guid, ctx).catch(() => []),
        fetchPersistStoreEntries(guid, ctx).catch(() => []),
      ]);
      if (abort.signal.aborted || this.selectedGuid !== guid) return;

      this.loadedData = { guid, details, attachments, persistEntries };
      this.renderTabsBar();
      this.renderDetailTab();
    } catch (err) {
      if (abort.signal.aborted) return;
      clearAndAppend(
        this.detailBodyEl,
        el('div', {
          className: 'ih-modal-error-box',
          textContent: err instanceof Error ? err.message : 'Failed to load message details.',
        })
      );
    }
  }

  private renderTabsBar(): void {
    const attCount = this.loadedData?.attachments.length ?? 0;
    const persistCount = this.loadedData?.persistEntries.length ?? 0;
    const tabs: Array<{ id: LogsTabId; label: string }> = [
      { id: 'info', label: 'Info & Custom Headers' },
      { id: 'attachments', label: `Attachments (${attCount})` },
      { id: 'persist', label: `Persist Store (${persistCount})` },
    ];

    const buttons = tabs.map((t) => {
      const btn = el('button', {
        type: 'button',
        className: `ih-modal-tab-btn${this.activeTab === t.id ? ' ih-active' : ''}`,
        textContent: t.label,
      });
      btn.addEventListener('click', () => {
        this.activeTab = t.id;
        this.renderTabsBar();
        this.renderDetailTab();
      });
      return btn;
    });

    clearAndAppend(this.tabsBarEl, ...buttons);
  }

  private renderDetailTab(): void {
    if (!this.loadedData) {
      clearAndAppend(
        this.detailBodyEl,
        el('div', { className: 'ih-modal-empty', textContent: 'Select a message from the left list.' })
      );
      return;
    }

    if (this.activeTab === 'info') {
      this.renderInfoTab(this.loadedData);
    } else if (this.activeTab === 'attachments') {
      this.renderAttachmentsTab(this.loadedData);
    } else {
      this.renderPersistTab(this.loadedData);
    }
  }

  private renderInfoTab(data: LoadedMessageData): void {
    const d = data.details;
    if (!d) {
      clearAndAppend(
        this.detailBodyEl,
        el('div', { className: 'ih-modal-empty', textContent: 'Message metadata unavailable.' })
      );
      return;
    }

    const duration =
      d.logStartMs !== null && d.logEndMs !== null && d.logEndMs >= d.logStartMs
        ? `${d.logEndMs - d.logStartMs} ms`
        : '-';

    const actions = el('div', { className: 'ih-logs-subchips' });
    const copyGuidBtn = el('button', {
      type: 'button',
      className: 'ih-modal-btn',
      textContent: 'Copy MessageGuid',
    });
    copyGuidBtn.addEventListener('click', () => {
      navigator.clipboard?.writeText(d.messageGuid).catch(() => {});
      copyGuidBtn.textContent = 'Copied!';
    });
    actions.appendChild(copyGuidBtn);

    if (this.options.onInspectTrace && d.logLevel === 'TRACE') {
      const traceBtn = el('button', {
        type: 'button',
        className: 'ih-modal-btn ih-modal-btn-primary',
        textContent: 'Inspect Inline Trace',
      });
      traceBtn.addEventListener('click', () => {
        const cb = this.options.onInspectTrace;
        this.close();
        cb?.(d.messageGuid);
      });
      actions.appendChild(traceBtn);
    }

    const metaRows = [
      { Name: 'MessageGuid', Value: d.messageGuid },
      { Name: 'Status', Value: d.status },
      { Name: 'CustomStatus', Value: d.customStatus || '-' },
      { Name: 'LogLevel', Value: d.logLevel },
      { Name: 'IntegrationFlow', Value: d.integrationFlowName || d.artifact?.name || '-' },
      { Name: 'Package', Value: d.artifact?.packageName || d.artifact?.packageId || '-' },
      { Name: 'Sender', Value: d.sender || '-' },
      { Name: 'Receiver', Value: d.receiver || '-' },
      { Name: 'CorrelationId', Value: d.correlationId || '-' },
      { Name: 'ApplicationMessageId', Value: d.applicationMessageId || '-' },
      { Name: 'TransactionId', Value: d.transactionId || '-' },
      { Name: 'LogStart', Value: d.logStartMs ? new Date(d.logStartMs).toISOString() : '-' },
      { Name: 'LogEnd', Value: d.logEndMs ? new Date(d.logEndMs).toISOString() : '-' },
      { Name: 'Duration', Value: duration },
    ];

    clearAndAppend(
      this.detailBodyEl,
      actions,
      el('div', { className: 'ih-modal-section-title', textContent: 'Message Overview' }),
      TraceModal.buildKeyValueTable(metaRows, false),
      el('div', { className: 'ih-modal-section-title', textContent: 'Custom Header Properties' }),
      TraceModal.buildKeyValueTable(d.customHeaders, true)
    );
  }

  private renderAttachmentsTab(data: LoadedMessageData): void {
    if (data.attachments.length === 0) {
      clearAndAppend(
        this.detailBodyEl,
        el('div', { className: 'ih-modal-empty', textContent: 'No RunLog / attachments found for this message.' })
      );
      return;
    }

    if (!this.selectedAttachmentId && data.attachments[0]) {
      this.selectedAttachmentId = data.attachments[0].Id;
    }

    const chips = el('div', { className: 'ih-logs-subchips' });
    const viewerSlot = el('div');

    for (const att of data.attachments) {
      const chip = el('button', {
        type: 'button',
        className: `ih-logs-chip${this.selectedAttachmentId === att.Id ? ' active' : ''}`,
        textContent: att.ContentType ? `${att.Name} (${att.ContentType})` : att.Name,
      });
      chip.addEventListener('click', () => {
        this.selectedAttachmentId = att.Id;
        this.renderAttachmentsTab(data);
      });
      chips.appendChild(chip);
    }

    clearAndAppend(this.detailBodyEl, chips, viewerSlot);

    const activeAtt = data.attachments.find((a) => a.Id === this.selectedAttachmentId);
    if (!activeAtt) return;

    this.subFetchAbortController?.abort();
    const abort = new AbortController();
    this.subFetchAbortController = abort;
    clearAndAppend(viewerSlot, el('div', { className: 'ih-modal-empty', textContent: `Loading ${activeAtt.Name}...` }));

    void fetchAttachmentBody(activeAtt.Id, this.getQueryContext(abort.signal))
      .then((body) => {
        if (abort.signal.aborted || this.selectedAttachmentId !== activeAtt.Id) return;
        clearAndAppend(
          viewerSlot,
          TraceModal.buildPayloadViewer(body, null, `${activeAtt.Name || 'attachment'}_${data.guid}`)
        );
      })
      .catch((err) => {
        if (abort.signal.aborted) return;
        clearAndAppend(
          viewerSlot,
          el('div', {
            className: 'ih-modal-error-box',
            textContent: err instanceof Error ? err.message : 'Failed to load attachment body.',
          })
        );
      });
  }

  private renderPersistTab(data: LoadedMessageData): void {
    if (data.persistEntries.length === 0) {
      clearAndAppend(
        this.detailBodyEl,
        el('div', { className: 'ih-modal-empty', textContent: 'No Persist / MessageStore entries for this message.' })
      );
      return;
    }

    if (!this.selectedPersistId && data.persistEntries[0]) {
      this.selectedPersistId = data.persistEntries[0].Id;
    }

    const chips = el('div', { className: 'ih-logs-subchips' });
    const viewerSlot = el('div');

    for (const entry of data.persistEntries) {
      const label = entry.MessageStoreId ? `${entry.MessageStoreId} (${entry.Id.slice(0, 8)}...)` : entry.Id;
      const chip = el('button', {
        type: 'button',
        className: `ih-logs-chip${this.selectedPersistId === entry.Id ? ' active' : ''}`,
        title: entry.Id,
        textContent: label,
      });
      chip.addEventListener('click', () => {
        this.selectedPersistId = entry.Id;
        this.renderPersistTab(data);
      });
      chips.appendChild(chip);
    }

    clearAndAppend(this.detailBodyEl, chips, viewerSlot);

    const activeEntry = data.persistEntries.find((e) => e.Id === this.selectedPersistId);
    if (!activeEntry) return;

    this.subFetchAbortController?.abort();
    const abort = new AbortController();
    this.subFetchAbortController = abort;
    clearAndAppend(viewerSlot, el('div', { className: 'ih-modal-empty', textContent: 'Loading persist entry...' }));

    const ctx = this.getQueryContext(abort.signal);
    void Promise.all([
      fetchPersistEntryBody(activeEntry.Id, ctx),
      fetchPersistEntryProperties(activeEntry.Id, ctx).catch(() => []),
    ])
      .then(([body, props]) => {
        if (abort.signal.aborted || this.selectedPersistId !== activeEntry.Id) return;
        clearAndAppend(
          viewerSlot,
          el('div', { className: 'ih-modal-section-title', textContent: 'Entry Properties' }),
          TraceModal.buildKeyValueTable(props, true),
          el('div', { className: 'ih-modal-section-title', textContent: 'Persisted Payload' }),
          TraceModal.buildPayloadViewer(
            body,
            null,
            `${activeEntry.MessageStoreId || 'persist'}_${activeEntry.Id}`
          )
        );
      })
      .catch((err) => {
        if (abort.signal.aborted) return;
        clearAndAppend(
          viewerSlot,
          el('div', {
            className: 'ih-modal-error-box',
            textContent: err instanceof Error ? err.message : 'Failed to load persist entry.',
          })
        );
      });
  }

  public close(): void {
    this.listAbortController?.abort();
    this.detailAbortController?.abort();
    this.subFetchAbortController?.abort();
    this.lifecycleController.abort();
    this.hostEl.remove();
    if (MessageLogsModal.activeInstance === this) {
      MessageLogsModal.activeInstance = null;
    }
  }
}
