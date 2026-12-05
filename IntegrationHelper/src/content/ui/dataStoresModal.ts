/**
 * Shadow DOM Data Store & JMS Queue Explorer Modal.
 * Wires DataStoreClient into an interactive UI without adding weight to content/index.js.
 */

import { DataStoreClient, type DataStoreEntrySummary, type JmsMessageSummary, type JmsQueueSummary } from '../../services/dataStoreClient';
import { TraceModal } from './traceModal';
import { clearAndAppend, createSvgIcon, el } from './dom';
import { attachShadowStylesheet } from './shadowStyles';

export interface DataStoresModalOptions {
  urlExtension?: string;
  theme?: 'light' | 'dark';
}

export class DataStoresModal {
  private static activeInstance: DataStoresModal | null = null;
  private hostEl: HTMLDivElement;
  private shadow: ShadowRoot;
  private tabsEl!: HTMLElement;
  private bodyEl!: HTMLElement;
  private client: DataStoreClient;
  private activeTab: 'datastore' | 'jms' = 'datastore';
  private lifecycle = new AbortController();

  private constructor(options: DataStoresModalOptions) {
    this.client = new DataStoreClient({ basePath: options.urlExtension || '' });

    this.hostEl = document.createElement('div');
    this.hostEl.id = 'ih-datastores-modal-host';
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
      { signal: this.lifecycle.signal }
    );

    void this.renderTab();
  }

  public static open(options: DataStoresModalOptions = {}): DataStoresModal {
    DataStoresModal.closeActive();
    DataStoresModal.activeInstance = new DataStoresModal(options);
    return DataStoresModal.activeInstance;
  }

  public static closeActive(): void {
    DataStoresModal.activeInstance?.close();
    DataStoresModal.activeInstance = null;
  }

  private buildShell(): void {
    const closeBtn = el(
      'button',
      { type: 'button', className: 'ih-modal-close-btn', title: 'Close (Esc)' },
      createSvgIcon('close', 16)
    );
    closeBtn.addEventListener('click', () => this.close());

    this.tabsEl = el('div', { className: 'ih-modal-tabs-bar' });
    this.bodyEl = el('div', { className: 'ih-modal-body' });

    const dialog = el(
      'div',
      { className: 'ih-modal-dialog ih-modal-fullscreen' },
      el(
        'div',
        { className: 'ih-modal-header' },
        el(
          'div',
          { className: 'ih-modal-title-area' },
          createSvgIcon('layers', 16),
          el('span', { className: 'ih-modal-title', textContent: 'Data Stores & JMS Queues' })
        ),
        closeBtn
      ),
      this.tabsEl,
      this.bodyEl
    );

    const backdrop = el('div', { className: 'ih-modal-backdrop' }, dialog);
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) this.close();
    });
    this.shadow.appendChild(backdrop);
  }

  private renderTabsBar(): void {
    const mkBtn = (id: 'datastore' | 'jms', label: string) => {
      const btn = el('button', {
        type: 'button',
        className: `ih-modal-tab-btn${this.activeTab === id ? ' ih-active' : ''}`,
        textContent: label,
      });
      btn.addEventListener('click', () => {
        this.activeTab = id;
        void this.renderTab();
      });
      return btn;
    };
    clearAndAppend(this.tabsEl, mkBtn('datastore', 'Data Store Entries'), mkBtn('jms', 'JMS Queues'));
  }

  private async renderTab(): Promise<void> {
    this.renderTabsBar();
    if (this.activeTab === 'datastore') {
      await this.renderDataStoresTab();
    } else {
      await this.renderJmsTab();
    }
  }

  private async renderDataStoresTab(): Promise<void> {
    const storeInput = el('input', {
      type: 'text',
      className: 'ih-logs-input',
      placeholder: 'Filter by DataStore Name (optional)',
      style: 'flex:1;',
    }) as HTMLInputElement;
    const loadBtn = el('button', {
      type: 'button',
      className: 'ih-modal-btn ih-modal-btn-primary',
      textContent: 'Load Entries',
    });

    const listEl = el('div', { className: 'ih-logs-list' });
    const detailEl = el('div', { className: 'ih-modal-body' });

    const loadEntries = async () => {
      clearAndAppend(listEl, el('div', { className: 'ih-modal-empty', textContent: 'Loading...' }));
      const entries = await this.client.getDataStoreEntries(storeInput.value.trim() || undefined, { top: 50 });
      if (entries.length === 0) {
        clearAndAppend(listEl, el('div', { className: 'ih-modal-empty', textContent: 'No Data Store entries found.' }));
        return;
      }

      const nodes = entries.map((entry: DataStoreEntrySummary) => {
        const row = el(
          'div',
          { className: 'ih-logs-item' },
          el('div', { className: 'ih-logs-item-top' }, el('span', { textContent: entry.dataStoreName || 'Global' })),
          el('div', { className: 'ih-logs-item-guid', textContent: entry.id }),
          entry.messageId
            ? el('div', { className: 'ih-logs-item-flow', textContent: `Msg: ${entry.messageId}` })
            : null
        );
        row.addEventListener('click', async () => {
          clearAndAppend(detailEl, el('div', { className: 'ih-modal-empty', textContent: 'Loading payload...' }));
          try {
            const res = await this.client.getDataStorePayload(entry.dataStoreName, entry.id);
            const delBtn = el('button', { type: 'button', className: 'ih-modal-btn', textContent: 'Delete Entry' });
            delBtn.addEventListener('click', async () => {
              const ok = await this.client.deleteDataStoreEntry(entry.dataStoreName, entry.id);
              if (ok) {
                clearAndAppend(detailEl, el('div', { className: 'ih-modal-empty', textContent: 'Entry deleted.' }));
                await loadEntries();
              }
            });
            const headerBar = el(
              'div',
              { className: 'ih-logs-subchips' },
              el('span', { className: 'ih-modal-step-badge', textContent: `${entry.dataStoreName} / ${entry.id}` }),
              delBtn
            );
            const payloadSlot = el('div');

            if (res.archiveFiles && res.archiveFiles.length > 0) {
              const fileChips = el('div', { className: 'ih-logs-subchips' });
              const renderFile = (file: { name: string; formatted: string }) => {
                clearAndAppend(
                  payloadSlot,
                  TraceModal.buildPayloadViewer(
                    file.formatted,
                    null,
                    `${entry.dataStoreName}_${entry.id}_${file.name}`
                  )
                );
              };
              res.archiveFiles.forEach((file, idx) => {
                const chip = el('button', {
                  type: 'button',
                  className: `ih-logs-chip${idx === 0 ? ' ih-active' : ''}`,
                  textContent: file.name,
                });
                chip.addEventListener('click', () => {
                  fileChips.querySelectorAll('.ih-logs-chip').forEach((c) => c.classList.remove('ih-active'));
                  chip.classList.add('ih-active');
                  renderFile(file);
                });
                fileChips.appendChild(chip);
              });
              clearAndAppend(detailEl, headerBar, fileChips, payloadSlot);
              renderFile(res.archiveFiles[0]!);
            } else {
              clearAndAppend(
                detailEl,
                headerBar,
                TraceModal.buildPayloadViewer(res.formatted || res.raw, null, `${entry.dataStoreName}_${entry.id}`)
              );
            }
          } catch (err) {
            clearAndAppend(
              detailEl,
              el('div', {
                className: 'ih-modal-error-box',
                textContent: err instanceof Error ? err.message : 'Failed to load Data Store payload.',
              })
            );
          }
        });
        return row;
      });
      clearAndAppend(listEl, ...nodes);
    };

    loadBtn.addEventListener('click', () => void loadEntries());
    clearAndAppend(
      this.bodyEl,
      el('div', { className: 'ih-logs-filters' }, storeInput, loadBtn),
      el('div', { className: 'ih-logs-split', style: 'height: calc(100% - 48px);' }, listEl, detailEl)
    );
    await loadEntries();
  }

  private async renderJmsTab(): Promise<void> {
    clearAndAppend(this.bodyEl, el('div', { className: 'ih-modal-empty', textContent: 'Loading JMS queues...' }));
    const queues = await this.client.getJmsQueues();

    const listEl = el('div', { className: 'ih-logs-list' });
    const detailEl = el('div', { className: 'ih-modal-body' });

    if (queues.length === 0) {
      clearAndAppend(this.bodyEl, el('div', { className: 'ih-modal-empty', textContent: 'No JMS queues returned by tenant.' }));
      return;
    }

    const qNodes = queues.map((q: JmsQueueSummary) => {
      const row = el(
        'div',
        { className: 'ih-logs-item' },
        el(
          'div',
          { className: 'ih-logs-item-top' },
          el('span', { textContent: q.queueName }),
          el('span', { textContent: `${q.messageCount ?? 0} msgs` })
        ),
        el('div', { className: 'ih-logs-item-guid', textContent: `State: ${q.status || 'ACTIVE'}` })
      );
      row.addEventListener('click', async () => {
        clearAndAppend(detailEl, el('div', { className: 'ih-modal-empty', textContent: `Loading messages in ${q.queueName}...` }));
        const msgs = await this.client.getQueueMessages(q.queueName, 50);
        if (msgs.length === 0) {
          clearAndAppend(detailEl, el('div', { className: 'ih-modal-empty', textContent: `Queue "${q.queueName}" is empty.` }));
          return;
        }
        const chips = el('div', { className: 'ih-logs-subchips' });
        const payloadSlot = el('div');
        for (const m of msgs as JmsMessageSummary[]) {
          const chip = el('button', { type: 'button', className: 'ih-logs-chip', textContent: m.messageId });
          chip.addEventListener('click', async () => {
            clearAndAppend(payloadSlot, el('div', { className: 'ih-modal-empty', textContent: 'Loading JMS payload...' }));
            const p = await this.client.getJmsMessagePayload(q.queueName, m.messageId);
            clearAndAppend(payloadSlot, TraceModal.buildPayloadViewer(p.formatted || p.raw, null, `${q.queueName}_${m.messageId}`));
          });
          chips.appendChild(chip);
        }
        clearAndAppend(detailEl, chips, payloadSlot);
      });
      return row;
    });

    clearAndAppend(listEl, ...qNodes);
    clearAndAppend(this.bodyEl, el('div', { className: 'ih-logs-split', style: 'height: 100%;' }, listEl, detailEl));
  }

  public close(): void {
    this.lifecycle.abort();
    this.hostEl.remove();
    if (DataStoresModal.activeInstance === this) {
      DataStoresModal.activeInstance = null;
    }
  }
}
