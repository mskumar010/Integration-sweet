/**
 * Command Palette & Tenant Search (Cmd/Ctrl+K + Drawer Search tab).
 * Indexes tenant packages/artifacts via workspace OData (with per-package fallback),
 * caches per tenant host in chrome.storage.local (15m TTL), and ranks results alongside
 * favorites, recent artifacts, jump targets, and active page actions.
 */

import {
  buildArtifactJumpTargets,
  buildArtifactPath,
  buildPackagePath,
  CPIH_JUMP_TARGETS,
  CPIH_WORKSPACE_TYPES,
} from '../../common/jumpTargets';
import { logger } from '../../common/logger';
import {
  paletteRecordPick,
  paletteSearch,
  paletteUsageBoost,
  type PaletteSearchItem,
  type PaletteUsageMap,
} from '../../common/paletteSearch';
import { buildHistoryView, type VisitEntry } from '../../common/visitHistory';
import { CpiApiClient } from '../cpi/api';
import { getTenantContext, type TenantContext } from '../cpi/tenant';
import { storageGet, storageSet } from '../../platform/chromeAdapter';
import { clearAndAppend, createSvgIcon, el } from './dom';
import { attachShadowStylesheet } from './shadowStyles';

interface IndexedPackage {
  id: string;
  name: string;
  workspace?: string;
}

interface IndexedArtifact {
  id: string;
  name: string;
  type: string;
  pkg: string;
  pkgName: string;
}

export interface PaletteTenantIndex {
  time: number;
  packages: IndexedPackage[];
  artifacts: IndexedArtifact[];
}

export interface CommandPaletteHostCallbacks {
  navigateInApp: (url: string) => void;
  showToast?: (message: string, title?: string, type?: 'info' | 'success' | 'warning' | 'error') => void;
  openSnippets?: () => void;
  toggleTrace?: () => void;
  theme?: 'light' | 'dark';
}

const INDEX_TTL_MS = 15 * 60 * 1000;
const PARALLEL_PKG_REQUESTS = 6;
let activeRefreshPromise: Promise<PaletteTenantIndex> | null = null;

function indexStorageKey(host: string): string {
  return `cpiHelper_paletteIndex_${host}`;
}

function usageStorageKey(host: string): string {
  return `cpiHelper_paletteUsage_${host}`;
}

async function fetchPaletteIndexOData(urlExtension: string): Promise<PaletteTenantIndex> {
  const ext = urlExtension ? `${urlExtension.replace(/^\/+|\/+$/g, '')}/` : '';
  const select = 'TechnicalName,DisplayName,Artifacts/Name,Artifacts/DisplayName,Artifacts/Type';
  const url = `/${ext}odata/1.0/workspace.svc/ContentEntities.ContentPackages?$expand=Artifacts&$select=${select}&$format=json`;
  const resp = await CpiApiClient.fetch<{
    d?: {
      results?: Array<{
        TechnicalName?: string;
        DisplayName?: string;
        Artifacts?: { results?: Array<{ Name?: string; DisplayName?: string; Type?: string }> };
      }>;
    };
  }>(url, { urlExtension });

  const packages: IndexedPackage[] = [];
  const artifacts: IndexedArtifact[] = [];
  for (const pkg of resp?.d?.results || []) {
    const id = String(pkg.TechnicalName || '');
    if (!id) continue;
    const name = String(pkg.DisplayName || id);
    packages.push({ id, name });
    for (const art of pkg.Artifacts?.results || []) {
      const type = String(art.Type || '');
      if (CPIH_WORKSPACE_TYPES[type] && art.Name) {
        artifacts.push({
          id: String(art.Name),
          name: String(art.DisplayName || art.Name),
          type,
          pkg: id,
          pkgName: name,
        });
      }
    }
  }
  return { time: Date.now(), packages, artifacts };
}

async function fetchPaletteIndexPerPackage(urlExtension: string): Promise<PaletteTenantIndex> {
  const ext = urlExtension ? `${urlExtension.replace(/^\/+|\/+$/g, '')}/` : '';
  const workspaces = await CpiApiClient.fetch<
    Array<{ id?: string; technicalName?: string; title?: string }>
  >(`/${ext}api/1.0/workspace/`, { urlExtension });
  const packages: IndexedPackage[] = (Array.isArray(workspaces) ? workspaces : [])
    .filter((w) => w.technicalName)
    .map((w) => ({
      id: String(w.technicalName),
      name: String(w.title || w.technicalName),
      workspace: w.id,
    }));

  const artifacts: IndexedArtifact[] = [];
  const queue = [...packages];
  const worker = async () => {
    for (let pkg = queue.shift(); pkg; pkg = queue.shift()) {
      if (!pkg.workspace) continue;
      try {
        const list = await CpiApiClient.fetch<
          Array<{ tooltip?: string; name?: string; type?: string }>
        >(`/${ext}api/1.0/workspace/${encodeURIComponent(pkg.workspace)}/artifacts/`, {
          urlExtension,
        });
        for (const art of Array.isArray(list) ? list : []) {
          const type = String(art.type || '');
          if (CPIH_WORKSPACE_TYPES[type] && art.tooltip) {
            artifacts.push({
              id: String(art.tooltip),
              name: String(art.name || art.tooltip),
              type,
              pkg: pkg.id,
              pkgName: pkg.name,
            });
          }
        }
      } catch (err) {
        logger.debug(`[CommandPalette] Skipping package ${pkg.id}:`, err);
      }
    }
  };
  await Promise.all(Array.from({ length: PARALLEL_PKG_REQUESTS }, worker));
  return {
    time: Date.now(),
    packages: packages.map(({ id, name }) => ({ id, name })),
    artifacts,
  };
}

export async function refreshPaletteIndex(ctx: TenantContext): Promise<PaletteTenantIndex> {
  if (!activeRefreshPromise) {
    activeRefreshPromise = (async () => {
      const index = await fetchPaletteIndexOData(ctx.urlExtension).catch(() =>
        fetchPaletteIndexPerPackage(ctx.urlExtension)
      );
      await storageSet('local', { [indexStorageKey(ctx.host)]: index });
      return index;
    })().finally(() => {
      activeRefreshPromise = null;
    });
  }
  return activeRefreshPromise;
}

function findSapDeployButton(): HTMLButtonElement | null {
  const titles = new Set(['deploy', 'bereitstellen']);
  return (
    Array.from(document.querySelectorAll('button')).find(
      (btn) =>
        btn.offsetParent !== null &&
        !btn.disabled &&
        btn.getAttribute('aria-disabled') !== 'true' &&
        titles.has(String(btn.title || btn.textContent || '').trim().toLowerCase())
    ) ?? null
  );
}

function pressUi5Button(btn: HTMLButtonElement | null): void {
  if (!btn) return;
  const opts: PointerEventInit = {
    bubbles: true,
    cancelable: true,
    button: 0,
    pointerId: 1,
    isPrimary: true,
    pointerType: 'mouse',
  };
  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
    btn.dispatchEvent(
      type.startsWith('pointer')
        ? new PointerEvent(type, opts)
        : new MouseEvent(type, opts)
    );
  }
}

export class CommandPalette {
  private static activeOverlay: HTMLDivElement | null = null;
  private static overlayAbort: AbortController | null = null;

  public static isModalOpen(): boolean {
    return Boolean(this.activeOverlay);
  }

  public static closeModal(): void {
    this.overlayAbort?.abort();
    this.overlayAbort = null;
    this.activeOverlay?.remove();
    this.activeOverlay = null;
  }

  private static async buildItems(
    ctx: TenantContext,
    callbacks: CommandPaletteHostCallbacks,
    index: PaletteTenantIndex | null,
    usage: PaletteUsageMap
  ): Promise<PaletteSearchItem[]> {
    const ext = ctx.urlExtension ? `/${ctx.urlExtension.replace(/^\/+|\/+$/g, '')}` : '';
    const map = new Map<string, PaletteSearchItem>();
    const now = Date.now();

    const add = (key: string, item: PaletteSearchItem) => {
      if (map.has(key)) return;
      const usageBoost = paletteUsageBoost(usage, key, now);
      map.set(key, {
        ...item,
        key,
        boost: (item.boost || 0) + usageBoost,
        hideWithoutQuery: usageBoost > 0 ? false : item.hideWithoutQuery,
      });
    };

    // 1. Page actions
    const deployBtn = findSapDeployButton();
    if (deployBtn) {
      add('action|deploy', {
        label: 'Deploy Active Artifact',
        sub: 'Action · SAP UI5 Editor',
        keywords: 'deploy bereitstellen publish',
        boost: 45,
        category: 'Action',
        run: () => pressUi5Button(findSapDeployButton()),
      });
    }
    if (callbacks.toggleTrace && ctx.activeArtifactId) {
      add('action|trace', {
        label: `Toggle TRACE on ${ctx.activeArtifactId}`,
        sub: 'Action · Trace Level',
        keywords: 'trace on off debug',
        boost: 45,
        category: 'Action',
        run: callbacks.toggleTrace,
      });
    }
    if (callbacks.openSnippets) {
      add('action|snippets', {
        label: 'Open iFlow Snippets Manager',
        sub: 'Action · Galilei Clipboard Snippets',
        keywords: 'snippets paste copy block',
        boost: 35,
        category: 'Action',
        run: callbacks.openSnippets,
      });
    }

    // 2. Active artifact jump targets
    if (ctx.activeArtifactId) {
      for (const target of buildArtifactJumpTargets({
        artifactId: ctx.activeArtifactId,
        artifactType: ctx.activeRawArtifactType || ctx.activeArtifactType,
        packageId: ctx.activePackageId,
        runtimeLocationId: ctx.runtimeLocationId,
      })) {
        add(`artifact-jump|${target.label}`, {
          label: target.label,
          sub: `${target.area} · ${ctx.activeArtifactId}`,
          boost: 42,
          category: 'Artifact',
          run: () => callbacks.navigateInApp(`${ext}${target.path}`),
        });
      }
    }

    // 3. History + Favorites
    const histKey = `visitedArtifacts_${ctx.host}`;
    const histData = await storageGet<Record<string, VisitEntry[]>>('sync', [histKey]);
    const histView = buildHistoryView(histData[histKey], null);
    for (const fav of histView.favorites) {
      add(`fav|${fav.type}|${fav.name}`, {
        label: fav.label,
        id: fav.name,
        sub: `★ Favorite · ${fav.type}`,
        boost: 40,
        category: 'Favorite',
        run: () => callbacks.navigateInApp(fav.url),
      });
    }
    histView.recent.forEach((entry, i) => {
      add(`rec|${entry.type}|${entry.name}`, {
        label: entry.label,
        id: entry.name,
        sub: `Recent · ${entry.type}`,
        boost: 30 - i,
        category: 'Recent',
        run: () => callbacks.navigateInApp(entry.url),
      });
    });

    // 4. Global jump targets
    for (const target of CPIH_JUMP_TARGETS) {
      add(`jump|${target.path}`, {
        label: target.label,
        sub: `Integration Suite · ${target.area}`,
        boost: target.toolbar ? 15 : 5,
        category: target.area,
        run: () => callbacks.navigateInApp(`${ext}${target.path}`),
      });
    }

    // 5. Indexed tenant packages & artifacts (hidden until user searches if large)
    if (index) {
      for (const pkg of index.packages) {
        add(`pkg|${pkg.id}`, {
          label: pkg.name,
          id: pkg.id,
          sub: 'Package',
          hideWithoutQuery: true,
          category: 'Package',
          run: () => callbacks.navigateInApp(`${ext}${buildPackagePath(pkg.id)}`),
        });
      }
      for (const art of index.artifacts) {
        const artPath = buildArtifactPath(art.pkg, art.type, art.id);
        if (!artPath) continue;
        add(`art|${art.pkg}|${art.id}`, {
          label: art.name,
          id: art.id,
          sub: `${art.type} · ${art.pkgName}`,
          hideWithoutQuery: true,
          category: art.type,
          run: () => callbacks.navigateInApp(`${ext}${artPath}`),
        });
      }
    }

    return [...map.values()];
  }

  public static mountIntoContainer(
    container: HTMLElement,
    callbacks: CommandPaletteHostCallbacks,
    onClose?: () => void
  ): void {
    const ctx = getTenantContext();
    let allItems: PaletteSearchItem[] = [];
    let filtered: PaletteSearchItem[] = [];
    let selectedIndex = 0;

    const searchInput = el('input', {
      type: 'search',
      className: 'ih-input',
      placeholder: 'Search iFlows, packages, jump targets, actions... (Cmd/Ctrl+K)',
      'aria-label': 'Command Palette Search',
    }) as HTMLInputElement;

    const refreshBtn = el('button', {
      type: 'button',
      className: 'ih-btn-secondary',
      title: 'Refresh tenant packages & artifacts index',
      textContent: 'Re-index',
    });

    const statusLine = el('div', {
      style: 'font-size: 11px; color: var(--ih-text-muted); margin: 4px 0 6px;',
      textContent: 'Loading tenant index...',
    });

    const listEl = el('div', {
      style: 'display: flex; flex-direction: column; gap: 3px; max-height: 360px; overflow-y: auto;',
    });

    const executePick = async (item: PaletteSearchItem) => {
      if (item.key) {
        const usageData = await storageGet<Record<string, PaletteUsageMap>>('local', [
          usageStorageKey(ctx.host),
        ]);
        const next = paletteRecordPick(usageData[usageStorageKey(ctx.host)], item.key);
        await storageSet('local', { [usageStorageKey(ctx.host)]: next });
      }
      onClose?.();
      await item.run?.();
    };

    const renderList = () => {
      filtered = paletteSearch(allItems, searchInput.value, 50);
      if (selectedIndex >= filtered.length) selectedIndex = Math.max(0, filtered.length - 1);

      if (filtered.length === 0) {
        clearAndAppend(
          listEl,
          el('div', { className: 'ih-empty-state', textContent: 'No matching artifacts or commands.' })
        );
        return;
      }

      const rows = filtered.map((item, idx) => {
        const row = el(
          'button',
          {
            type: 'button',
            className: `ih-jump-item${idx === selectedIndex ? ' ih-btn-primary' : ''}`,
            style:
              'display:flex; justify-content:space-between; align-items:center; width:100%; padding:7px 9px; border:1px solid var(--ih-border-light); border-radius:5px; text-align:left; cursor:pointer;',
          },
          el(
            'div',
            { style: 'min-width:0; flex:1;' },
            el('div', {
              textContent: item.label,
              style: 'font-weight:600; font-size:12px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;',
            }),
            item.sub
              ? el('div', {
                  textContent: item.sub,
                  style: 'font-size:10.5px; opacity:0.78; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;',
                })
              : null
          ),
          item.category ? el('span', { className: 'ih-pill', textContent: item.category }) : null
        );
        row.addEventListener('click', () => void executePick(item));
        return row;
      });
      clearAndAppend(listEl, ...rows);
    };

    const hydrate = async (forceRefresh = false) => {
      const [idxData, usageData] = await Promise.all([
        storageGet<Record<string, PaletteTenantIndex>>('local', [indexStorageKey(ctx.host)]),
        storageGet<Record<string, PaletteUsageMap>>('local', [usageStorageKey(ctx.host)]),
      ]);
      let index = idxData[indexStorageKey(ctx.host)] || null;
      const usage = usageData[usageStorageKey(ctx.host)] || {};

      allItems = await this.buildItems(ctx, callbacks, index, usage);
      statusLine.textContent = index
        ? `Indexed ${index.artifacts.length} artifacts in ${index.packages.length} packages`
        : 'Showing quick actions, history & jump targets...';
      renderList();

      const stale = !index || Date.now() - index.time > INDEX_TTL_MS;
      if (forceRefresh || stale) {
        try {
          index = await refreshPaletteIndex(ctx);
          allItems = await this.buildItems(ctx, callbacks, index, usage);
          statusLine.textContent = `Indexed ${index.artifacts.length} artifacts in ${index.packages.length} packages`;
          renderList();
        } catch (err) {
          logger.debug('[CommandPalette] Background index refresh failed:', err);
          if (!index) statusLine.textContent = 'Tenant workspace index unavailable (showing local targets).';
        }
      }
    };

    searchInput.addEventListener('input', () => {
      selectedIndex = 0;
      renderList();
    });
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        selectedIndex = Math.min(filtered.length - 1, selectedIndex + 1);
        renderList();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        selectedIndex = Math.max(0, selectedIndex - 1);
        renderList();
      } else if (e.key === 'Enter' && filtered[selectedIndex]) {
        e.preventDefault();
        void executePick(filtered[selectedIndex]!);
      } else if (e.key === 'Escape' && onClose) {
        e.preventDefault();
        onClose();
      }
    });

    refreshBtn.addEventListener('click', () => {
      statusLine.textContent = 'Refreshing tenant index...';
      void hydrate(true);
    });

    const headerBar = el(
      'div',
      { style: 'display:flex; gap:6px; align-items:center;' },
      el('div', { style: 'flex:1;' }, searchInput),
      refreshBtn
    );

    clearAndAppend(container, headerBar, statusLine, listEl);
    window.setTimeout(() => searchInput.focus(), 10);
    void hydrate(false);
  }

  public static openModal(callbacks: CommandPaletteHostCallbacks): void {
    this.closeModal();
    this.overlayAbort = new AbortController();

    const host = document.createElement('div');
    host.id = 'ih-command-palette-host';
    host.setAttribute('data-theme', callbacks.theme || 'light');
    const shadow = host.attachShadow({ mode: 'open' });
    attachShadowStylesheet(shadow, 'traceModal.css');

    const closeBtn = el(
      'button',
      { type: 'button', className: 'ih-modal-close-btn', title: 'Close (Esc)' },
      createSvgIcon('close', 16)
    );
    closeBtn.addEventListener('click', () => this.closeModal());

    const body = el('div', { className: 'ih-modal-body' });
    const dialog = el(
      'div',
      {
        className: 'ih-modal-dialog',
        style: 'width: min(680px, 94vw); height: auto; max-height: 78vh;',
      },
      el(
        'div',
        { className: 'ih-modal-header' },
        el(
          'div',
          { className: 'ih-modal-title-area' },
          createSvgIcon('search', 16),
          el('span', { className: 'ih-modal-title', textContent: 'Command Palette (Cmd/Ctrl+K)' })
        ),
        closeBtn
      ),
      body
    );

    const backdrop = el('div', { className: 'ih-modal-backdrop' }, dialog);
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) this.closeModal();
    });

    shadow.appendChild(backdrop);
    document.body.appendChild(host);
    this.activeOverlay = host;

    document.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape') this.closeModal();
      },
      { signal: this.overlayAbort.signal }
    );

    this.mountIntoContainer(body, callbacks, () => this.closeModal());
  }
}
