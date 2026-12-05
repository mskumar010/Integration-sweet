/**
 * KeystoreView Component.
 * Autonomous UI component for inspecting SAP Cloud Integration keystore entries.
 * Adheres to SAP Horizon design guidelines with dark/light theme support.
 * Encapsulated for use inside Shadow DOM with zero global CSS pollution.
 */

import { KeystoreMonitor, type KeystoreEntry, type KeystoreSummary, type KeystoreStatus } from '../cpi/keystoreMonitor';
import { logger } from '../../common/logger';
import { clearAndAppend, el } from './dom';

export class KeystoreView {
  private container: HTMLElement | null = null;
  private currentSummary: KeystoreSummary | null = null;
  private searchQuery = '';
  private selectedStatusFilter: KeystoreStatus | 'all' = 'all';
  private sortColumn: 'alias' | 'status' | 'daysRemaining' | 'keyType' = 'daysRemaining';
  private sortAsc = true;

  /**
   * Mounts the Keystore view into the provided target element.
   */
  public async mount(target: HTMLElement): Promise<void> {
    this.container = target;
    this.renderLoading();
    try {
      this.currentSummary = await KeystoreMonitor.fetchSummary();
      this.render();
    } catch (err) {
      logger.error('[KeystoreView] Error loading keystore summary:', err);
      this.renderError('Failed to load keystore entries from SAP OData API.');
    }
  }

  /**
   * Renders loading state.
   */
  private renderLoading(): void {
    if (!this.container) return;
    clearAndAppend(
      this.container,
      el(
        'div',
        {
          className: 'ih-keystore-loading',
          role: 'status',
          'aria-live': 'polite',
          style: 'padding: 24px; text-align: center; color: var(--ih-text-muted, #6b7280);',
        },
        el('span', { textContent: 'Loading Keystore entries...' })
      )
    );
  }

  /**
   * Renders error state.
   */
  private renderError(message: string): void {
    if (!this.container) return;
    const retryBtn = el('button', {
      className: 'ih-btn ih-btn-refresh',
      style: 'margin-top: 12px; padding: 6px 12px; cursor: pointer;',
      textContent: 'Retry',
    });
    retryBtn.addEventListener('click', () => this.refresh(true));
    clearAndAppend(
      this.container,
      el(
        'div',
        {
          className: 'ih-keystore-error',
          role: 'alert',
          style: 'padding: 24px; text-align: center; color: #bb0000;',
        },
        el('p', { textContent: message }),
        retryBtn
      )
    );
  }

  /**
   * Refreshes keystore data from API.
   */
  public async refresh(force = true): Promise<void> {
    this.renderLoading();
    try {
      this.currentSummary = await KeystoreMonitor.fetchSummary(force);
      this.render();
    } catch (err) {
      this.renderError('Failed to refresh keystore entries.');
    }
  }

  /**
   * Main render method.
   */
  public render(): void {
    if (!this.container || !this.currentSummary) return;

    const filtered = this.getFilteredEntries();

    this.container.replaceChildren();
    const root = document.createElement('div');
    root.className = 'ih-keystore-container';
    root.style.display = 'flex';
    root.style.flexDirection = 'column';
    root.style.height = '100%';
    root.style.fontSize = '13px';
    root.style.fontFamily = 'var(--ih-font, system-ui, sans-serif)';

    // 1. Header Toolbar
    const toolbar = document.createElement('div');
    toolbar.className = 'ih-keystore-toolbar';
    toolbar.style.padding = '12px';
    toolbar.style.borderBottom = '1px solid var(--ih-border, #e5e7eb)';
    toolbar.style.display = 'flex';
    toolbar.style.flexDirection = 'column';
    toolbar.style.gap = '8px';

    // Search input
    const searchRow = document.createElement('div');
    searchRow.style.display = 'flex';
    searchRow.style.gap = '8px';

    const input = document.createElement('input');
    input.type = 'search';
    input.placeholder = 'Search aliases or types...';
    input.className = 'ih-keystore-search';
    input.value = this.searchQuery;
    input.style.flex = '1';
    input.style.padding = '6px 10px';
    input.style.borderRadius = '4px';
    input.style.border = '1px solid var(--ih-border, #ccc)';
    input.style.background = 'var(--ih-bg-input, #fff)';
    input.style.color = 'var(--ih-text, #333)';
    input.addEventListener('input', (e) => {
      this.searchQuery = (e.target as HTMLInputElement).value;
      this.renderTableContent();
    });

    const refreshBtn = document.createElement('button');
    refreshBtn.textContent = '↻';
    refreshBtn.title = 'Refresh Keystore';
    refreshBtn.className = 'ih-keystore-refresh-btn';
    refreshBtn.style.padding = '6px 12px';
    refreshBtn.style.cursor = 'pointer';
    refreshBtn.addEventListener('click', () => this.refresh(true));

    searchRow.appendChild(input);
    searchRow.appendChild(refreshBtn);
    toolbar.appendChild(searchRow);

    // Filter Chips
    const chipsRow = document.createElement('div');
    chipsRow.style.display = 'flex';
    chipsRow.style.gap = '6px';
    chipsRow.style.flexWrap = 'wrap';

    const chipConfigs: Array<{ label: string; filter: KeystoreStatus | 'all'; count: number; color?: string }> = [
      { label: 'All', filter: 'all', count: this.currentSummary.entries.length },
      { label: 'Expired', filter: 'expired', count: this.currentSummary.expiredCount, color: '#bb0000' },
      { label: 'Critical', filter: 'critical', count: this.currentSummary.criticalCount, color: '#e9730c' },
      { label: 'Warning', filter: 'warning', count: this.currentSummary.warningCount, color: '#ca8a04' },
      { label: 'Healthy', filter: 'healthy', count: this.currentSummary.healthyCount, color: '#107e3e' },
    ];

    for (const chip of chipConfigs) {
      const chipBtn = document.createElement('button');
      chipBtn.textContent = `${chip.label} (${chip.count})`;
      chipBtn.className = 'ih-chip';
      chipBtn.style.padding = '3px 8px';
      chipBtn.style.fontSize = '11px';
      chipBtn.style.borderRadius = '12px';
      chipBtn.style.border = '1px solid var(--ih-border, #ddd)';
      chipBtn.style.cursor = 'pointer';
      chipBtn.style.background = this.selectedStatusFilter === chip.filter ? 'var(--ih-primary, #0070f2)' : 'transparent';
      chipBtn.style.color = this.selectedStatusFilter === chip.filter ? '#fff' : (chip.color || 'inherit');
      chipBtn.addEventListener('click', () => {
        this.selectedStatusFilter = chip.filter;
        this.render();
      });
      chipsRow.appendChild(chipBtn);
    }
    toolbar.appendChild(chipsRow);
    root.appendChild(toolbar);

    // 2. Table Container
    const tableWrap = document.createElement('div');
    tableWrap.className = 'ih-keystore-table-wrap';
    tableWrap.style.flex = '1';
    tableWrap.style.overflow = 'auto';

    const table = document.createElement('table');
    table.className = 'ih-keystore-table';
    table.style.width = '100%';
    table.style.borderCollapse = 'collapse';
    table.style.textAlign = 'left';

    // Thead
    const thead = document.createElement('thead');
    thead.style.position = 'sticky';
    thead.style.top = '0';
    thead.style.background = 'var(--ih-bg-header, #f9fafb)';
    thead.style.borderBottom = '1px solid var(--ih-border, #e5e7eb)';

    const trHead = document.createElement('tr');
    const cols: Array<{ id: 'alias' | 'status' | 'daysRemaining' | 'keyType'; label: string }> = [
      { id: 'alias', label: 'Alias' },
      { id: 'status', label: 'Status' },
      { id: 'daysRemaining', label: 'Expiry (Days)' },
      { id: 'keyType', label: 'Type' },
    ];

    for (const col of cols) {
      const th = document.createElement('th');
      th.style.padding = '8px 12px';
      th.style.cursor = 'pointer';
      th.style.userSelect = 'none';
      th.textContent = col.label + (this.sortColumn === col.id ? (this.sortAsc ? ' ↑' : ' ↓') : '');
      th.addEventListener('click', () => {
        if (this.sortColumn === col.id) {
          this.sortAsc = !this.sortAsc;
        } else {
          this.sortColumn = col.id;
          this.sortAsc = true;
        }
        this.renderTableContent();
      });
      trHead.appendChild(th);
    }
    thead.appendChild(trHead);
    table.appendChild(thead);

    // Tbody
    const tbody = document.createElement('tbody');
    tbody.className = 'ih-keystore-tbody';
    table.appendChild(tbody);
    tableWrap.appendChild(table);
    root.appendChild(tableWrap);

    this.container.appendChild(root);
    this.populateRows(tbody, filtered);
  }

  /**
   * Updates table body without redrawing the whole toolbar.
   */
  private renderTableContent(): void {
    if (!this.container) return;
    const tbody = this.container.querySelector('.ih-keystore-tbody') as HTMLElement;
    if (tbody) {
      const filtered = this.getFilteredEntries();
      this.populateRows(tbody, filtered);
    }
  }

  /**
   * Filters and sorts current entries.
   */
  public getFilteredEntries(): KeystoreEntry[] {
    if (!this.currentSummary) return [];

    let list = this.currentSummary.entries.slice();

    // 1. Status Filter
    if (this.selectedStatusFilter !== 'all') {
      list = list.filter((e) => e.status === this.selectedStatusFilter);
    }

    // 2. Search Query
    if (this.searchQuery.trim()) {
      const q = this.searchQuery.toLowerCase();
      list = list.filter((e) => e.alias.toLowerCase().includes(q) || e.keyType.toLowerCase().includes(q));
    }

    // 3. Sorting
    list.sort((a, b) => {
      let cmp = 0;
      if (this.sortColumn === 'alias') {
        cmp = a.alias.localeCompare(b.alias);
      } else if (this.sortColumn === 'keyType') {
        cmp = a.keyType.localeCompare(b.keyType);
      } else if (this.sortColumn === 'daysRemaining') {
        cmp = a.daysRemaining - b.daysRemaining;
      } else if (this.sortColumn === 'status') {
        const p: Record<KeystoreStatus, number> = { expired: 0, critical: 1, warning: 2, unknown: 3, healthy: 4 };
        cmp = p[a.status] - p[b.status];
      }
      return this.sortAsc ? cmp : -cmp;
    });

    return list;
  }

  /**
   * Populates tbody rows.
   */
  private populateRows(tbody: HTMLElement, entries: KeystoreEntry[]): void {
    tbody.replaceChildren();
    if (entries.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 4;
      td.style.padding = '24px';
      td.style.textAlign = 'center';
      td.style.color = 'var(--ih-text-muted, #9ca3af)';
      td.textContent = 'No keystore entries match current filter.';
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }

    for (const entry of entries) {
      const tr = document.createElement('tr');
      tr.style.borderBottom = '1px solid var(--ih-border, #f3f4f6)';

      // Alias cell
      const tdAlias = document.createElement('td');
      tdAlias.style.padding = '8px 12px';
      tdAlias.style.fontWeight = '500';
      tdAlias.textContent = entry.alias;

      // Status pill cell
      const tdStatus = document.createElement('td');
      tdStatus.style.padding = '8px 12px';
      const pill = document.createElement('span');
      pill.textContent = entry.status.toUpperCase();
      pill.style.padding = '2px 8px';
      pill.style.borderRadius = '10px';
      pill.style.fontSize = '11px';
      pill.style.fontWeight = '600';

      if (entry.status === 'expired') {
        pill.style.background = '#fee2e2';
        pill.style.color = '#991b1b';
      } else if (entry.status === 'critical') {
        pill.style.background = '#ffedd5';
        pill.style.color = '#9a3412';
      } else if (entry.status === 'warning') {
        pill.style.background = '#fef9c3';
        pill.style.color = '#854d0e';
      } else {
        pill.style.background = '#dcfce7';
        pill.style.color = '#166534';
      }
      tdStatus.appendChild(pill);

      // Days remaining cell
      const tdDays = document.createElement('td');
      tdDays.style.padding = '8px 12px';
      tdDays.textContent = entry.daysRemaining < 0 ? `${Math.abs(entry.daysRemaining)} days ago` : `${entry.daysRemaining} days`;

      // KeyType cell
      const tdType = document.createElement('td');
      tdType.style.padding = '8px 12px';
      tdType.textContent = entry.keyType;

      tr.appendChild(tdAlias);
      tr.appendChild(tdStatus);
      tr.appendChild(tdDays);
      tr.appendChild(tdType);
      tbody.appendChild(tr);
    }
  }

  /**
   * Destroys view and clears listeners.
   */
  public destroy(): void {
    if (this.container) {
      this.container.replaceChildren();
      this.container = null;
    }
  }
}
