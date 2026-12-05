/**
 * Shadow DOM iFlow Snippets Manager.
 * Reads/writes SAP CPI localStorage["GalileiClipboard"], prunes extraneous diagram data via
 * snippetClipboard.ts, persists snippets in chrome.storage.local, and resets CopyPasteManager cache
 * cleanly through MAIN-world pageBridge.
 */

import {
  createSnippetRecord,
  extractSnippetSteps,
  GALILEI_CLIPBOARD_KEY,
  parseSnippetImport,
  pruneSnippetClipboard,
  snippetExportText,
  SNIPPETS_STORAGE_KEY,
  type CpiSnippetRecord,
  type GalileiClipboardContent,
} from '../../common/snippetClipboard';
import { storageGet, storageSet } from '../../platform/chromeAdapter';
import { getTenantContext } from '../cpi/tenant';
import { clearAndAppend, createSvgIcon, el } from './dom';
import { attachShadowStylesheet } from './shadowStyles';

export interface SnippetsModalOptions {
  theme?: 'light' | 'dark';
  onResetGalileiClipboard: () => void;
  showToast?: (message: string, title?: string, type?: 'info' | 'success' | 'warning' | 'error') => void;
}

export class SnippetsModal {
  private static activeHost: HTMLDivElement | null = null;
  private static abort: AbortController | null = null;

  public static close(): void {
    this.abort?.abort();
    this.abort = null;
    this.activeHost?.remove();
    this.activeHost = null;
  }

  private static readEditorClipboard(): GalileiClipboardContent | null {
    try {
      const raw = localStorage.getItem(GALILEI_CLIPBOARD_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as GalileiClipboardContent;
      return parsed && parsed.diagramContent && Array.isArray(parsed.copyObjectIds)
        ? parsed
        : null;
    } catch {
      return null;
    }
  }

  private static async loadSnippets(): Promise<CpiSnippetRecord[]> {
    const stored = await storageGet<Record<string, unknown>>('local', [SNIPPETS_STORAGE_KEY]);
    const list = Array.isArray(stored[SNIPPETS_STORAGE_KEY])
      ? (stored[SNIPPETS_STORAGE_KEY] as CpiSnippetRecord[])
      : [];

    let migrated = false;
    const pruned = list.map((s) => {
      const nextContent = pruneSnippetClipboard(s.content);
      if (nextContent.diagramContent === s.content?.diagramContent) return s;
      migrated = true;
      return { ...s, content: nextContent };
    });
    if (migrated) {
      await storageSet('local', { [SNIPPETS_STORAGE_KEY]: pruned }).catch(() => {});
    }
    return pruned;
  }

  private static async saveSnippets(snippets: CpiSnippetRecord[]): Promise<void> {
    await storageSet('local', { [SNIPPETS_STORAGE_KEY]: snippets });
  }

  public static open(options: SnippetsModalOptions): void {
    this.close();
    this.abort = new AbortController();

    const host = document.createElement('div');
    host.id = 'ih-snippets-modal-host';
    host.setAttribute('data-theme', options.theme || 'light');
    const shadow = host.attachShadow({ mode: 'open' });
    attachShadowStylesheet(shadow, 'traceModal.css');

    const bodyEl = el('div', { className: 'ih-modal-body' });
    const closeBtn = el(
      'button',
      { type: 'button', className: 'ih-modal-close-btn', title: 'Close (Esc)' },
      createSvgIcon('close', 16)
    );
    closeBtn.addEventListener('click', () => this.close());

    const dialog = el(
      'div',
      {
        className: 'ih-modal-dialog',
        style: 'width: min(760px, 94vw); height: min(82vh, 720px);',
      },
      el(
        'div',
        { className: 'ih-modal-header' },
        el(
          'div',
          { className: 'ih-modal-title-area' },
          createSvgIcon('copy', 16),
          el('span', { className: 'ih-modal-title', textContent: 'iFlow Snippets' })
        ),
        closeBtn
      ),
      bodyEl
    );

    const backdrop = el('div', { className: 'ih-modal-backdrop' }, dialog);
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) this.close();
    });
    shadow.appendChild(backdrop);
    document.body.appendChild(host);
    this.activeHost = host;

    document.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape') this.close();
      },
      { signal: this.abort.signal }
    );

    void this.renderBody(bodyEl, options);
  }

  private static async renderBody(bodyEl: HTMLElement, options: SnippetsModalOptions): Promise<void> {
    const snippets = await this.loadSnippets();
    const clipboard = this.readEditorClipboard();
    const ctx = getTenantContext();

    const nameInput = el('input', {
      type: 'text',
      className: 'ih-logs-input',
      placeholder: 'New snippet name...',
      style: 'flex:1;',
    }) as HTMLInputElement;

    if (clipboard) {
      const clipSteps = extractSnippetSteps(clipboard);
      if (clipSteps.length > 0) {
        nameInput.value = clipSteps.map((s) => s.name).join(', ').slice(0, 60);
      }
    }

    const saveClipBtn = el('button', {
      type: 'button',
      className: 'ih-modal-btn ih-modal-btn-primary',
      textContent: 'Save Copied Steps',
      disabled: !clipboard,
    });
    saveClipBtn.addEventListener('click', async () => {
      if (!clipboard) return;
      const record = createSnippetRecord(clipboard, nameInput.value.trim() || 'Snippet', '', {
        artifact: ctx.activeArtifactId,
        host: ctx.host.split('.')[0],
      });
      await this.saveSnippets([record, ...snippets]);
      options.showToast?.(`Saved "${record.name}".`, 'Snippets', 'success');
      void this.renderBody(bodyEl, options);
    });

    const importArea = el('textarea', {
      className: 'ih-logs-input',
      rows: '2',
      placeholder: 'Paste exported snippet JSON to import...',
      style: 'width:100%; font-family: monospace; margin-top: 6px;',
    }) as HTMLTextAreaElement;
    const importBtn = el('button', {
      type: 'button',
      className: 'ih-modal-btn',
      textContent: 'Import JSON',
    });
    importBtn.addEventListener('click', async () => {
      try {
        const rec = parseSnippetImport(importArea.value);
        await this.saveSnippets([rec, ...snippets]);
        options.showToast?.(`Imported "${rec.name}".`, 'Snippets', 'success');
        void this.renderBody(bodyEl, options);
      } catch (err) {
        options.showToast?.(
          err instanceof Error ? err.message : 'Invalid snippet JSON.',
          'Import Failed',
          'error'
        );
      }
    });

    const nodes: HTMLElement[] = [
      el(
        'div',
        {
          style: 'font-size: 11.5px; color: var(--ih-m-muted); margin-bottom: 10px;',
          textContent:
            'Snippets capture only copied iFlow steps (stripped of unrelated flow context), preserving credentials/addresses — share carefully.',
        }
      ),
      el(
        'div',
        { style: 'display:flex; gap:8px; align-items:center; margin-bottom: 8px;' },
        nameInput,
        saveClipBtn
      ),
      el('div', { style: 'margin-bottom: 14px;' }, importArea, el('div', { style: 'margin-top:4px;' }, importBtn)),
      el('div', { className: 'ih-modal-section-title', textContent: `Saved Snippets (${snippets.length})` }),
    ];

    if (snippets.length === 0) {
      nodes.push(
        el('div', {
          className: 'ih-modal-empty',
          textContent: 'Copy step(s) inside an iFlow diagram, then click Save Copied Steps.',
        })
      );
      clearAndAppend(bodyEl, ...nodes);
      return;
    }

    for (const snippet of snippets) {
      const steps = extractSnippetSteps(snippet.content);
      const stepSummary = steps.map((s) => `${s.name} (${s.type})`).join(', ') || 'Snippet';

      const useBtn = el('button', {
        type: 'button',
        className: 'ih-modal-btn ih-modal-btn-primary',
        textContent: 'Load into Clipboard',
      });
      useBtn.addEventListener('click', () => {
        localStorage.setItem(GALILEI_CLIPBOARD_KEY, JSON.stringify(snippet.content));
        options.onResetGalileiClipboard();
        options.showToast?.(
          `Loaded "${snippet.name}" — press Ctrl/Cmd+V in Edit mode to paste.`,
          'Snippets',
          'success'
        );
      });

      const copyJsonBtn = el('button', {
        type: 'button',
        className: 'ih-modal-btn',
        textContent: 'Copy JSON',
      });
      copyJsonBtn.addEventListener('click', () => {
        navigator.clipboard?.writeText(snippetExportText(snippet)).catch(() => {});
        options.showToast?.('Snippet JSON copied.', 'Snippets', 'info');
      });

      const delBtn = el('button', {
        type: 'button',
        className: 'ih-modal-btn',
        textContent: 'Delete',
      });
      delBtn.addEventListener('click', async () => {
        await this.saveSnippets(snippets.filter((s) => s.id !== snippet.id));
        void this.renderBody(bodyEl, options);
      });

      nodes.push(
        el(
          'div',
          {
            style:
              'padding:10px; border:1px solid var(--ih-m-border); border-radius:6px; margin-bottom:8px; background:var(--ih-m-bg-alt);',
          },
          el(
            'div',
            { style: 'display:flex; justify-content:space-between; align-items:center; gap:8px;' },
            el('strong', { textContent: snippet.name }),
            el('span', {
              style: 'font-size:11px; color:var(--ih-m-muted);',
              textContent: snippet.source?.artifact || '',
            })
          ),
          el('div', {
            style: 'font-size:11.5px; color:var(--ih-m-muted); margin:4px 0 8px;',
            textContent: stepSummary,
          }),
          el('div', { style: 'display:flex; gap:6px; flex-wrap:wrap;' }, useBtn, copyJsonBtn, delBtn)
        )
      );
    }

    clearAndAppend(bodyEl, ...nodes);
  }
}
