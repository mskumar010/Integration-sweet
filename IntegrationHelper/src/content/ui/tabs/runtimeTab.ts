/**
 * Runtime Locations Tab.
 * Queries RuntimeLocationListCommand and lets the user switch active Edge / Cloud runtime.
 */

import {
  fetchRuntimeLocations,
  setSelectedRuntimeLocation,
  type RuntimeLocation,
} from '../../cpi/tenant';
import { clearAndAppend, el } from '../dom';
import type { DrawerTabContext } from './types';

export class RuntimeTab {
  private container: HTMLElement | null = null;
  private locations: RuntimeLocation[] = [];
  private loading = false;

  constructor(private readonly host: DrawerTabContext) {}

  public mount(target: HTMLElement): void {
    this.container = target;
    void this.refresh();
  }

  public destroy(): void {
    this.container = null;
  }

  public async refresh(): Promise<void> {
    if (!this.container) return;
    const ctx = this.host.getTenantContext();
    this.loading = true;
    this.render();

    this.locations = await fetchRuntimeLocations(ctx.urlExtension).catch(() => [
      { id: 'cloudintegration', state: 'STARTED', type: 'Cloud Integration', typeId: 'CPICLOUD' },
    ]);
    this.loading = false;
    this.render();
  }

  public render(): void {
    if (!this.container) return;
    const ctx = this.host.getTenantContext();

    const refreshBtn = el('button', {
      type: 'button',
      className: 'ih-btn-secondary',
      textContent: this.loading ? 'Refreshing...' : 'Refresh',
    });
    refreshBtn.addEventListener('click', () => void this.refresh());

    const header = el(
      'div',
      { className: 'ih-card-header' },
      el('span', { className: 'ih-card-title', textContent: 'Runtime Environments' }),
      refreshBtn
    );

    const list = el('div', { style: 'display: flex; flex-direction: column; gap: 6px;' });
    for (const loc of this.locations) {
      const isSelected = ctx.runtimeLocationId === loc.id;
      const btn = el(
        'button',
        {
          type: 'button',
          className: isSelected ? 'ih-btn-primary' : 'ih-btn-secondary',
          style: 'justify-content: space-between; width: 100%; text-align: left;',
        },
        el(
          'span',
          { style: 'display:flex; flex-direction:column; align-items:flex-start;' },
          el('span', { textContent: loc.id, style: 'font-weight: 700;' }),
          el('span', {
            textContent: `${loc.type || 'Runtime'} · ${loc.state || 'ACTIVE'}`,
            style: 'font-size: 10.5px; opacity: 0.85;',
          })
        ),
        isSelected ? el('span', { className: 'ih-pill', textContent: 'ACTIVE' }) : null
      );
      btn.addEventListener('click', async () => {
        setSelectedRuntimeLocation(loc.id, true);
        await this.host.onRuntimeChanged();
        this.host.showToast(`Switched runtime to ${loc.id}`, 'Runtime Switcher', 'success');
        this.render();
      });
      list.appendChild(btn);
    }

    clearAndAppend(
      this.container,
      el('div', { className: 'ih-card' }, header, list)
    );
  }
}
