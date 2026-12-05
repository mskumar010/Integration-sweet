/**
 * Recently Visited & Favorites Tab.
 * Shares per-tenant `visitedArtifacts_${host}` key in chrome.storage.sync with Popup.
 */

import {
  buildHistoryView,
  toggleFavorite,
  type VisitEntry,
  type VisitViewItem,
} from '../../../common/visitHistory';
import { onStorageChanged, storageGet, storageSet } from '../../../platform/chromeAdapter';
import { clearAndAppend, createSvgIcon, el } from '../dom';
import type { DrawerTabContext } from './types';

export class RecentTab {
  private container: HTMLElement | null = null;
  private stopListener: (() => void) | null = null;
  private entries: VisitEntry[] = [];

  constructor(private readonly host: DrawerTabContext) {}

  private getStorageKey(): string {
    return `visitedArtifacts_${this.host.getTenantContext().host}`;
  }

  public mount(target: HTMLElement): void {
    this.container = target;
    void this.load();
    if (!this.stopListener) {
      this.stopListener = onStorageChanged((changes, area) => {
        if (area === 'sync' && changes[this.getStorageKey()]) {
          void this.load();
        }
      });
    }
  }

  public destroy(): void {
    this.stopListener?.();
    this.stopListener = null;
    this.container = null;
  }

  public async load(): Promise<void> {
    if (!this.container) return;
    const key = this.getStorageKey();
    const data = await storageGet<Record<string, VisitEntry[]>>('sync', [key]);
    this.entries = Array.isArray(data[key]) ? data[key] : [];
    this.render();
  }

  private async handleToggleFavorite(item: VisitViewItem): Promise<void> {
    const res = toggleFavorite(this.entries, { name: item.name, type: item.type });
    if (!res.ok) {
      this.host.showToast(res.error || 'Could not update favorite.', 'Favorites', 'warning');
      return;
    }
    this.entries = res.entries;
    await storageSet('sync', { [this.getStorageKey()]: res.entries });
    this.render();
  }

  private renderRow(item: VisitViewItem): HTMLElement {
    const link = el(
      'a',
      {
        className: 'ih-recent-link',
        href: item.url,
        title: item.url,
      },
      el('span', { className: 'ih-recent-name', textContent: item.label }),
      el('span', { className: 'ih-recent-type', textContent: item.type })
    );
    link.addEventListener('click', (e) => {
      e.preventDefault();
      this.host.navigateInApp(item.url);
    });

    const starBtn = el(
      'button',
      {
        type: 'button',
        className: `ih-star-btn${item.favorit ? ' ih-starred' : ''}`,
        title: item.favorit ? 'Remove favorite' : 'Add to favorites',
      },
      createSvgIcon('star', 14)
    );
    starBtn.addEventListener('click', () => void this.handleToggleFavorite(item));

    return el('div', { className: 'ih-recent-row' }, link, starBtn);
  }

  public render(): void {
    if (!this.container) return;
    const ctx = this.host.getTenantContext();
    const current =
      ctx.activeArtifactId || ctx.activePackageId
        ? {
            name: (ctx.activeArtifactId || ctx.activePackageId)!,
            type: ctx.activeRawArtifactType || ctx.activeArtifactType || 'Other',
          }
        : null;
    const view = buildHistoryView(this.entries, current);

    const favCard = el(
      'div',
      { className: 'ih-card' },
      el(
        'div',
        { className: 'ih-card-header' },
        el('span', { className: 'ih-card-title', textContent: `Favorites (${view.favorites.length})` })
      ),
      ...(view.favorites.length > 0
        ? view.favorites.map((item) => this.renderRow(item))
        : [el('div', { className: 'ih-empty-state', style: 'padding: 10px;', textContent: 'Star artifacts below to pin them here.' })])
    );

    const recentCard = el(
      'div',
      { className: 'ih-card' },
      el(
        'div',
        { className: 'ih-card-header' },
        el('span', { className: 'ih-card-title', textContent: `Recently Visited (${view.recent.length})` })
      ),
      ...(view.recent.length > 0
        ? view.recent.map((item) => this.renderRow(item))
        : [el('div', { className: 'ih-empty-state', style: 'padding: 10px;', textContent: 'Visit an iFlow or Package to populate history.' })])
    );

    clearAndAppend(this.container, favCard, recentCard);
  }
}
