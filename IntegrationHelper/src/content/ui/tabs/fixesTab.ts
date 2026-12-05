/**
 * iSuite UI Fixes Tab ("UI Quirks").
 * Dedicated panel for fixing SAP Integration Suite UI pain points
 * (e.g. Properties pane minimized by default in the iFlow editor),
 * structured via UI_QUIRKS so additional fixes plug in cleanly later.
 */

import { storageGet, storageSet } from '../../../platform/chromeAdapter';
import {
  QUIRK_PROPERTIES_HEIGHT_KEY,
  setUiQuirkAutoEnabled,
  UI_QUIRKS,
} from '../../cpi/uiQuirks';
import { clearAndAppend, el } from '../dom';
import type { DrawerTabContext } from './types';

export class FixesTab {
  private container: HTMLElement | null = null;

  constructor(private readonly host: DrawerTabContext) {}

  public mount(target: HTMLElement): void {
    this.container = target;
    void this.renderAsync();
  }

  public destroy(): void {
    this.container = null;
  }

  public async renderAsync(): Promise<void> {
    if (!this.container) return;
    const ctx = this.host.getTenantContext();
    const keys = [
      QUIRK_PROPERTIES_HEIGHT_KEY,
      ...UI_QUIRKS.map((q) => q.autoStorageKey).filter((k): k is string => Boolean(k)),
    ];
    const prefs = await storageGet<Record<string, unknown>>('local', keys);
    if (!this.container) return;

    const nodes: HTMLElement[] = [
      el(
        'div',
        { className: 'ih-card' },
        el(
          'div',
          { className: 'ih-card-header' },
          el('span', { className: 'ih-card-title', textContent: 'SAP Integration Suite UI Fixes' }),
          el('span', { className: 'ih-pill', textContent: String(UI_QUIRKS.length) })
        ),
        el('div', {
          style: 'font-size: 11.5px; color: var(--ih-text-secondary);',
          textContent:
            'One-click and automatic fixes for SAP Integration Suite UI quirks. Additional fixes will appear here.',
        })
      ),
    ];

    for (const quirk of UI_QUIRKS) {
      const applicable = quirk.isApplicable(ctx);
      const applyBtn = el('button', {
        type: 'button',
        className: 'ih-btn-primary',
        textContent: 'Fix Now',
      });
      applyBtn.addEventListener('click', () => {
        void quirk.apply();
      });

      const controls = el('div', { style: 'display:flex; flex-direction:column; gap:6px; margin-top:8px;' });

      if (quirk.id === 'expand-properties-pane') {
        const currentPct = String(Number(prefs[QUIRK_PROPERTIES_HEIGHT_KEY]) || 38);
        const pctSelect = el('select', { className: 'ih-select' }) as HTMLSelectElement;
        for (const [val, lbl] of [
          ['28', 'Compact (28%)'],
          ['38', 'Balanced (38%)'],
          ['50', 'Half Screen (50%)'],
          ['62', 'Tall (62%)'],
        ] as const) {
          const opt = el('option', { value: val, textContent: lbl }) as HTMLOptionElement;
          if (val === currentPct) opt.selected = true;
          pctSelect.appendChild(opt);
        }
        pctSelect.addEventListener('change', async () => {
          await storageSet('local', { [QUIRK_PROPERTIES_HEIGHT_KEY]: Number(pctSelect.value) });
        });
        controls.appendChild(
          el('label', { className: 'ih-field-label' }, el('span', { textContent: 'Target Properties Height' }), pctSelect)
        );
      }

      if (quirk.autoStorageKey) {
        const storageKey = quirk.autoStorageKey;
        const cb = el('input', { type: 'checkbox' }) as HTMLInputElement;
        cb.checked = prefs[storageKey] === true;
        cb.addEventListener('change', async () => {
          await setUiQuirkAutoEnabled(storageKey, cb.checked);
          this.host.showToast(
            cb.checked ? `Auto-fix enabled: ${quirk.title}` : `Auto-fix disabled: ${quirk.title}`,
            'UI Fixes',
            'info'
          );
        });
        controls.appendChild(
          el('label', { className: 'ih-toggle-row' }, el('span', { textContent: 'Auto-fix on iFlow load' }), cb)
        );
      }

      controls.appendChild(el('div', { style: 'display:flex; gap:6px;' }, applyBtn));

      nodes.push(
        el(
          'div',
          { className: 'ih-card' },
          el(
            'div',
            { className: 'ih-card-header' },
            el('span', { className: 'ih-card-title', textContent: quirk.title }),
            el('span', {
              className: 'ih-pill',
              textContent: applicable ? 'Ready' : 'iFlow Editor',
            })
          ),
          el('div', {
            style: 'font-size: 11.5px; color: var(--ih-text-secondary); line-height: 1.4;',
            textContent: quirk.description,
          }),
          controls
        )
      );
    }

    clearAndAppend(this.container, ...nodes);
  }
}
