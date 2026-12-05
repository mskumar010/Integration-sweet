/**
 * Shadow DOM Security Materials / Credentials Search Modal.
 * Matches CPI Helper Mode-Script.js search + 1-click copy inside Shadow DOM.
 */

import { fetchSecurityMaterials, type SecurityMaterialEntry } from '../cpi/credentials';
import { clearAndAppend, createSvgIcon, el } from './dom';
import { attachShadowStylesheet } from './shadowStyles';

export interface CredentialsModalOptions {
  urlExtension?: string;
  theme?: 'light' | 'dark';
  showToast?: (message: string, title?: string, type?: 'info' | 'success' | 'warning' | 'error') => void;
}

export class CredentialsModal {
  private static activeInstance: CredentialsModal | null = null;
  private hostEl: HTMLDivElement;
  private shadow: ShadowRoot;
  private listEl!: HTMLElement;
  private searchInput!: HTMLInputElement;
  private entries: SecurityMaterialEntry[] = [];
  private loading = true;
  private errorMessage = '';
  private abort = new AbortController();

  private constructor(private readonly options: CredentialsModalOptions) {
    this.hostEl = document.createElement('div');
    this.hostEl.id = 'ih-credentials-modal-host';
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
      { signal: this.abort.signal }
    );

    void this.load();
  }

  public static open(options: CredentialsModalOptions = {}): CredentialsModal {
    CredentialsModal.closeActive();
    CredentialsModal.activeInstance = new CredentialsModal(options);
    return CredentialsModal.activeInstance;
  }

  public static closeActive(): void {
    CredentialsModal.activeInstance?.close();
    CredentialsModal.activeInstance = null;
  }

  private buildShell(): void {
    const closeBtn = el(
      'button',
      { type: 'button', className: 'ih-modal-close-btn', title: 'Close (Esc)' },
      createSvgIcon('close', 16)
    );
    closeBtn.addEventListener('click', () => this.close());

    const refreshBtn = el(
      'button',
      { type: 'button', className: 'ih-modal-btn', textContent: 'Refresh' }
    );
    refreshBtn.addEventListener('click', () => void this.load());

    this.searchInput = el('input', {
      type: 'search',
      className: 'ih-logs-input',
      placeholder: 'Search deployed security credentials by name or type...',
      style: 'flex:1;',
    }) as HTMLInputElement;
    this.searchInput.addEventListener('input', () => this.renderList());

    this.listEl = el('div', { className: 'ih-modal-body' });

    const dialog = el(
      'div',
      { className: 'ih-modal-dialog', style: 'max-width: 720px; width: 92vw; height: 76vh;' },
      el(
        'div',
        { className: 'ih-modal-header' },
        el(
          'div',
          { className: 'ih-modal-title-area' },
          createSvgIcon('search', 16),
          el('span', { className: 'ih-modal-title', textContent: 'Security Materials & Credentials Search' })
        ),
        closeBtn
      ),
      el(
        'div',
        { className: 'ih-logs-filters' },
        this.searchInput,
        refreshBtn
      ),
      this.listEl
    );

    const backdrop = el('div', { className: 'ih-modal-backdrop' }, dialog);
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) this.close();
    });

    this.shadow.appendChild(backdrop);
    window.setTimeout(() => this.searchInput.focus(), 0);
  }

  private async load(): Promise<void> {
    this.loading = true;
    this.errorMessage = '';
    this.renderList();

    try {
      this.entries = await fetchSecurityMaterials(this.options.urlExtension || '', this.abort.signal);
    } catch (err) {
      if (this.abort.signal.aborted) return;
      this.errorMessage = err instanceof Error ? err.message : 'Unable to fetch security materials';
      this.entries = [];
    } finally {
      if (!this.abort.signal.aborted) {
        this.loading = false;
        this.renderList();
      }
    }
  }

  private copyCredentialName(name: string): void {
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(name).then(
        () => this.options.showToast?.('Credential alias copied to clipboard.', name, 'success'),
        () => this.options.showToast?.('Failed to copy credential alias.', 'Clipboard', 'warning')
      );
    } else {
      this.options.showToast?.(name, 'Credential Alias', 'info');
    }
  }

  private renderList(): void {
    const emptyNode = (text: string) =>
      el('div', {
        style: 'padding:24px;text-align:center;color:var(--ih-m-muted);font-size:12.5px;',
        textContent: text,
      });

    if (this.loading) {
      clearAndAppend(this.listEl, emptyNode('Loading deployed credentials...'));
      return;
    }

    if (this.errorMessage) {
      clearAndAppend(
        this.listEl,
        emptyNode(`Could not load Security Materials: ${this.errorMessage}`)
      );
      return;
    }

    const q = this.searchInput.value.trim().toLowerCase();
    const filtered = q
      ? this.entries.filter(
          (e) =>
            e.name.toLowerCase().includes(q) ||
            e.categoryLabel.toLowerCase().includes(q) ||
            e.categoryKey.toLowerCase().includes(q)
        )
      : this.entries;

    if (filtered.length === 0) {
      clearAndAppend(
        this.listEl,
        emptyNode(
          this.entries.length === 0 ? 'No deployed credentials found on tenant.' : 'No matching credentials.'
        )
      );
      return;
    }

    const nodes = filtered.map((entry) => {
      const copyBtn = el('button', {
        type: 'button',
        className: 'ih-modal-btn',
        textContent: 'Copy Name',
        title: `Copy ${entry.name}`,
      });
      copyBtn.addEventListener('click', () => this.copyCredentialName(entry.name));

      return el(
        'div',
        {
          style:
            'display:flex; justify-content:space-between; align-items:center; gap:10px; padding:8px 10px; border:1px solid var(--ih-m-border); border-radius:6px; margin-bottom:6px; background:var(--ih-m-bg-alt);',
        },
        el(
          'div',
          { style: 'min-width:0; flex:1;' },
          el('div', {
            textContent: entry.name,
            style: 'font-weight:600; font-size:12.5px; word-break:break-word; color:var(--ih-m-text);',
          }),
          el('div', {
            textContent: entry.categoryLabel,
            style: 'font-size:11px; color:var(--ih-m-muted); margin-top:2px;',
          })
        ),
        copyBtn
      );
    });

    clearAndAppend(this.listEl, ...nodes);
  }

  public close(): void {
    this.abort.abort();
    this.hostEl.remove();
    if (CredentialsModal.activeInstance === this) {
      CredentialsModal.activeInstance = null;
    }
  }
}
