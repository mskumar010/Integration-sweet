/**
 * Shadow DOM Deep Search & Where-Used Modal.
 * Indexes tenant iFlow BPMN/IFLW XML payloads via workspace API and searches with DeepSearchEngine.
 */

import { extractZipEntries, isZipBytes } from '../../common/archiveDecompressor';
import { DeepSearchEngine, type IFlowFile } from '../../services/deepSearchEngine';
import {
  buildCacheKey,
  clearHostBundleCache,
  getAllCachedBundlesForHost,
  putCachedBundle,
} from '../../services/iflowIndexCache';
import { CpiApiClient, encodeODataKey } from '../cpi/api';
import { fetchIflowResourceText } from '../cpi/workspace';
import { getTenantContext } from '../cpi/tenant';
import { clearAndAppend, createSvgIcon, el } from './dom';
import { attachShadowStylesheet } from './shadowStyles';

function yieldToMain(): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, 0));
}

export interface DeepSearchModalOptions {
  urlExtension?: string;
  packageId?: string | null;
  theme?: 'light' | 'dark';
  navigateInApp?: (url: string) => void;
}

export class DeepSearchModal {
  private static activeInstance: DeepSearchModal | null = null;
  private static engine = new DeepSearchEngine();

  private hostEl: HTMLDivElement;
  private shadow: ShadowRoot;
  private queryInput!: HTMLInputElement;
  private statusEl!: HTMLElement;
  private resultsEl!: HTMLElement;
  private mode: 'text' | 'where-used' = 'text';
  private scopeAllPackages = false;
  private crawlAbort: AbortController | null = null;
  private lifecycle = new AbortController();

  private constructor(private readonly options: DeepSearchModalOptions) {
    this.hostEl = document.createElement('div');
    this.hostEl.id = 'ih-deep-search-modal-host';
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

    void this.warmFromCache();
    this.renderResults();
  }

  private async warmFromCache(): Promise<void> {
    if (DeepSearchModal.engine.getIFlowCount() > 0) return;
    const host = getTenantContext().host;
    const cached = await getAllCachedBundlesForHost(host).catch(() => new Map());
    if (cached.size === 0 || this.lifecycle.signal.aborted) return;

    for (const bundle of cached.values()) {
      DeepSearchModal.engine.indexIFlow({
        id: bundle.id,
        name: bundle.name,
        packageId: bundle.packageId,
        xmlContent: bundle.xmlContent,
        files: bundle.files,
      });
      await yieldToMain();
      if (this.lifecycle.signal.aborted) return;
    }
    const summary = DeepSearchModal.engine.getWhereUsedSummary();
    this.statusEl.textContent = `${summary.totalIFlows} flows · ${summary.totalEndpoints} endpoints (cached)`;
    this.renderResults();
  }

  public static open(options: DeepSearchModalOptions = {}): DeepSearchModal {
    DeepSearchModal.closeActive();
    DeepSearchModal.activeInstance = new DeepSearchModal(options);
    return DeepSearchModal.activeInstance;
  }

  public static closeActive(): void {
    DeepSearchModal.activeInstance?.close();
    DeepSearchModal.activeInstance = null;
  }

  private buildShell(): void {
    const closeBtn = el(
      'button',
      { type: 'button', className: 'ih-modal-close-btn', title: 'Close (Esc)' },
      createSvgIcon('close', 16)
    );
    closeBtn.addEventListener('click', () => this.close());

    this.statusEl = el('span', {
      className: 'ih-modal-step-badge',
      textContent: `${DeepSearchModal.engine.getIFlowCount()} flows indexed`,
    });

    this.queryInput = el('input', {
      type: 'search',
      className: 'ih-logs-input',
      placeholder: 'Search XML/scripts (supports /regex/i) or ProcessDirect/JMS endpoint...',
      style: 'flex:1;',
    }) as HTMLInputElement;
    this.queryInput.addEventListener('input', () => this.renderResults());

    const textModeBtn = el('button', {
      type: 'button',
      className: 'ih-modal-btn ih-modal-btn-primary',
      textContent: 'Full-Text Search',
    });
    const whereModeBtn = el('button', {
      type: 'button',
      className: 'ih-modal-btn',
      textContent: 'Where-Used Endpoints',
    });

    const syncButtons = () => {
      textModeBtn.className = `ih-modal-btn${this.mode === 'text' ? ' ih-modal-btn-primary' : ''}`;
      whereModeBtn.className = `ih-modal-btn${this.mode === 'where-used' ? ' ih-modal-btn-primary' : ''}`;
    };

    textModeBtn.addEventListener('click', () => {
      this.mode = 'text';
      syncButtons();
      this.renderResults();
    });
    whereModeBtn.addEventListener('click', () => {
      this.mode = 'where-used';
      syncButtons();
      this.renderResults();
    });

    const crawlBtn = el('button', {
      type: 'button',
      className: 'ih-modal-btn',
      textContent: 'Index Package iFlows',
    });
    const cancelBtn = el('button', {
      type: 'button',
      className: 'ih-modal-btn',
      textContent: 'Cancel',
      style: 'display:none;',
    });
    cancelBtn.addEventListener('click', () => {
      this.crawlAbort?.abort();
    });
    crawlBtn.addEventListener('click', () => void this.crawlPackages(crawlBtn, cancelBtn));

    const scopeBtn = this.options.packageId
      ? el('button', {
          type: 'button',
          className: 'ih-modal-btn',
          textContent: `Scope: ${this.options.packageId}`,
          title: 'Toggle between current package only and all tenant packages',
        })
      : null;
    scopeBtn?.addEventListener('click', () => {
      this.scopeAllPackages = !this.scopeAllPackages;
      scopeBtn.textContent = this.scopeAllPackages
        ? 'Scope: All Packages'
        : `Scope: ${this.options.packageId}`;
    });

    const clearCacheBtn = el('button', {
      type: 'button',
      className: 'ih-modal-btn',
      textContent: 'Clear Cache',
      title: 'Clear IndexedDB offline cache for this tenant',
    });
    clearCacheBtn.addEventListener('click', async () => {
      const host = getTenantContext().host;
      await clearHostBundleCache(host);
      DeepSearchModal.engine.clear();
      this.statusEl.textContent = '0 flows indexed (cache cleared)';
      this.renderResults();
    });

    const filterBar = el(
      'div',
      { className: 'ih-logs-filters' },
      this.queryInput,
      textModeBtn,
      whereModeBtn,
      scopeBtn,
      crawlBtn,
      cancelBtn,
      clearCacheBtn
    );

    this.resultsEl = el('div', { className: 'ih-modal-body' });

    const dialog = el(
      'div',
      { className: 'ih-modal-dialog ih-modal-fullscreen' },
      el(
        'div',
        { className: 'ih-modal-header' },
        el(
          'div',
          { className: 'ih-modal-title-area' },
          createSvgIcon('search', 16),
          el('span', { className: 'ih-modal-title', textContent: 'Deep Search & Where-Used Explorer' }),
          this.statusEl
        ),
        closeBtn
      ),
      filterBar,
      this.resultsEl
    );

    const backdrop = el('div', { className: 'ih-modal-backdrop' }, dialog);
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) this.close();
    });
    this.shadow.appendChild(backdrop);
    window.setTimeout(() => this.queryInput.focus(), 10);
  }

  private async crawlPackages(btn: HTMLButtonElement, cancelBtn: HTMLButtonElement): Promise<void> {
    this.crawlAbort?.abort();
    const crawlAbort = new AbortController();
    this.crawlAbort = crawlAbort;
    const onModalAbort = () => crawlAbort.abort();
    this.lifecycle.signal.addEventListener('abort', onModalAbort, { once: true });

    btn.setAttribute('disabled', 'true');
    cancelBtn.style.display = 'inline-flex';
    this.statusEl.textContent = 'Checking packages & cached iFlow versions...';
    const ctx = getTenantContext();
    const urlExt = this.options.urlExtension ?? ctx.urlExtension;
    const ext = urlExt ? `${urlExt.replace(/^\/+|\/+$/g, '')}/` : '';
    const pkgFilter = this.scopeAllPackages ? null : this.options.packageId || null;

    try {
      const cachedMap = await getAllCachedBundlesForHost(ctx.host).catch(() => new Map());

      // Correct SAP OData V1 package-scoped enumeration: IntegrationPackages -> IntegrationDesigntimeArtifacts
      const pkgResp = await CpiApiClient.fetch<{
        d?: { results?: Array<{ Id?: string; Name?: string }> };
      }>(`/${ext}odata/api/v1/IntegrationPackages?$format=json&$select=Id,Name`, {
        urlExtension: urlExt,
        signal: crawlAbort.signal,
      }).catch(() => null);

      const allPackages = (pkgResp?.d?.results || []).filter(
        (p) => p.Id && (!pkgFilter || p.Id === pkgFilter)
      );

      const odataArtifacts: Array<{ Id?: string; Version?: string; Name?: string; PackageId?: string }> = [];
      for (const pkg of allPackages.slice(0, 25)) {
        if (!pkg.Id || crawlAbort.signal.aborted) break;
        const artResp = await CpiApiClient.fetch<{
          d?: { results?: Array<{ Id?: string; Version?: string; Name?: string; PackageId?: string }> };
        }>(
          `/${ext}odata/api/v1/IntegrationPackages('${encodeODataKey(
            pkg.Id
          )}')/IntegrationDesigntimeArtifacts?$format=json&$select=Id,Version,Name,PackageId`,
          { urlExtension: urlExt, signal: crawlAbort.signal }
        ).catch(() => null);
        for (const item of artResp?.d?.results || []) {
          if (item.Id) {
            odataArtifacts.push({
              ...item,
              PackageId: item.PackageId || pkg.Id,
            });
          }
        }
      }

      let reused = 0;
      let fetched = 0;

      if (odataArtifacts.length > 0) {
        const targets = odataArtifacts.slice(0, 80);
        const queue = [...targets];
        const worker = async () => {
          while (queue.length > 0 && !crawlAbort.signal.aborted) {
            const art = queue.shift();
            if (!art?.Id) continue;
            const flowId = art.Id;
            const version = String(art.Version || 'active');
            const cached = cachedMap.get(flowId);

            if (cached && cached.version === version) {
              DeepSearchModal.engine.indexIFlow({
                id: cached.id,
                name: cached.name,
                packageId: cached.packageId,
                xmlContent: cached.xmlContent,
                files: cached.files,
              });
              reused++;
              await yieldToMain();
              continue;
            }

            const bundleUrl = `/${ext}odata/api/v1/IntegrationDesigntimeArtifacts(Id='${encodeODataKey(
              flowId
            )}',Version='${encodeODataKey(version)}')/$value`;
            const buf = await CpiApiClient.fetch<ArrayBuffer>(bundleUrl, {
              urlExtension: urlExt,
              responseType: 'arrayBuffer',
              signal: crawlAbort.signal,
            }).catch(() => null);

            if (buf && isZipBytes(new Uint8Array(buf))) {
              const entries = await extractZipEntries(new Uint8Array(buf));
              const iflwEntry = entries.find((e) => e.name.toLowerCase().endsWith('.iflw'));
              const extraFiles: IFlowFile[] = entries
                .filter(
                  (e) =>
                    !e.name.toLowerCase().endsWith('.iflw') &&
                    /\.(?:groovy|js|xslt|xsl|mmap|prop|properties|json|xml)$/i.test(e.name)
                )
                .map((e) => ({ path: e.name, content: e.text }));

              if (iflwEntry?.text) {
                const name = art.Name || flowId;
                const packageId = art.PackageId || '';
                DeepSearchModal.engine.indexIFlow({
                  id: flowId,
                  name,
                  packageId,
                  xmlContent: iflwEntry.text,
                  files: extraFiles,
                });
                await putCachedBundle({
                  key: buildCacheKey(ctx.host, flowId),
                  host: ctx.host,
                  id: flowId,
                  name,
                  packageId,
                  version,
                  xmlContent: iflwEntry.text,
                  files: extraFiles,
                  updatedAt: Date.now(),
                });
                fetched++;
                this.statusEl.textContent = `Indexed ${fetched} updated · ${reused} cached...`;
              }
            }
            await yieldToMain();
          }
        };

        // Strict concurrency cap <= 2 per extension-engineer guideline #15
        await Promise.all([worker(), worker()]);
      } else {
        // Fallback: workspace API (direct .iflw fetch when OData bundle download is unavailable)
        const workspaces = await CpiApiClient.fetch<
          Array<{ id?: string; technicalName?: string; title?: string }>
        >(`/${ext}api/1.0/workspace/`, { urlExtension: urlExt, signal: crawlAbort.signal });
        const targetWs = Array.isArray(workspaces)
          ? pkgFilter
            ? workspaces.filter((w) => w.technicalName === pkgFilter)
            : workspaces.slice(0, 20)
          : [];

        for (const ws of targetWs) {
          if (!ws.id || crawlAbort.signal.aborted) break;
          const artifacts = await CpiApiClient.fetch<
            Array<{ entityID?: string; id?: string; tooltip?: string; name?: string; type?: string; version?: string }>
          >(`/${ext}api/1.0/workspace/${encodeURIComponent(ws.id)}/artifacts/`, {
            urlExtension: urlExt,
            signal: crawlAbort.signal,
          }).catch(() => []);

          const flows = artifacts.filter((a) => a.type === 'IFlow' && (a.entityID || a.id) && a.tooltip);
          for (const f of flows) {
            if (crawlAbort.signal.aborted) break;
            const entityId = (f.entityID || f.id)!;
            const flowId = f.tooltip!;
            const xml = await fetchIflowResourceText(
              entityId,
              `component/defaultResource/resource/src/main/resources/scenarioflows/integrationflow/${encodeURIComponent(
                flowId
              )}.iflw`,
              urlExt
            ).catch(() => '');
            if (xml && xml.includes('<')) {
              const name = f.name || flowId;
              const packageId = ws.technicalName || ws.id;
              DeepSearchModal.engine.indexIFlow({ id: flowId, name, packageId, xmlContent: xml });
              await putCachedBundle({
                key: buildCacheKey(ctx.host, flowId),
                host: ctx.host,
                id: flowId,
                name,
                packageId,
                version: f.version || 'workspace',
                xmlContent: xml,
                files: [],
                updatedAt: Date.now(),
              });
              fetched++;
            }
            await yieldToMain();
          }
        }
      }

      const summary = DeepSearchModal.engine.getWhereUsedSummary();
      const suffix = crawlAbort.signal.aborted ? 'stopped' : `+${fetched} fetched, ${reused} cached`;
      this.statusEl.textContent = `${summary.totalIFlows} flows · ${summary.totalEndpoints} endpoints (${suffix})`;
      this.renderResults();
    } catch (err) {
      if (!crawlAbort.signal.aborted) {
        this.statusEl.textContent = err instanceof Error ? err.message : 'Indexing failed';
      }
    } finally {
      this.lifecycle.signal.removeEventListener('abort', onModalAbort);
      cancelBtn.style.display = 'none';
      btn.removeAttribute('disabled');
    }
  }

  private renderResults(): void {
    const query = this.queryInput.value.trim();
    if (DeepSearchModal.engine.getIFlowCount() === 0) {
      clearAndAppend(
        this.resultsEl,
        el('div', {
          className: 'ih-modal-empty',
          textContent: 'Click "Index Package iFlows" to fetch iFlow XML models and search endpoints or code.',
        })
      );
      return;
    }

    if (this.mode === 'where-used') {
      const endpoints = query ? [query] : DeepSearchModal.engine.getAllEndpoints();
      if (endpoints.length === 0) {
        clearAndAppend(this.resultsEl, el('div', { className: 'ih-modal-empty', textContent: 'No endpoints indexed yet.' }));
        return;
      }

      const cards: HTMLElement[] = [];
      for (const ep of endpoints.slice(0, 40)) {
        const resList = DeepSearchModal.engine.searchWhereUsed(ep);
        for (const res of resList) {
          cards.push(
            el(
              'div',
              { className: 'ih-msg-details-box', style: 'margin-bottom:8px; padding:10px;' },
              el('div', { style: 'font-weight:700;', textContent: `${res.endpoint} (${res.type})` }),
              el('div', {
                textContent: `Providers (${res.providers.length}): ${res.providers.map((m) => m.iflowName || m.iflowId).join(', ') || 'None'}`,
              }),
              el('div', {
                textContent: `Consumers (${res.consumers.length}): ${res.consumers.map((m) => m.iflowName || m.iflowId).join(', ') || 'None'}`,
              })
            )
          );
        }
      }
      clearAndAppend(
        this.resultsEl,
        ...(cards.length > 0 ? cards : [el('div', { className: 'ih-modal-empty', textContent: 'No endpoint references matched.' })])
      );
      return;
    }

    if (!query) {
      clearAndAppend(
        this.resultsEl,
        el('div', {
          className: 'ih-modal-empty',
          textContent: 'Enter text or /regex/flags to search across indexed iFlows.',
        })
      );
      return;
    }

    let searchExpr: string | RegExp = query;
    const regexMatch = /^\/(.+)\/([gimsuy]*)$/.exec(query);
    if (regexMatch && regexMatch[1]) {
      try {
        searchExpr = new RegExp(regexMatch[1], regexMatch[2] || 'i');
      } catch {
        searchExpr = query;
      }
    }

    const matches = DeepSearchModal.engine.searchFullText(searchExpr, { maxResults: 80 });
    if (matches.length === 0) {
      clearAndAppend(this.resultsEl, el('div', { className: 'ih-modal-empty', textContent: 'No matches found.' }));
      return;
    }

    const openFlowLink = (iflowId: string, packageId?: string) => {
      if (!this.options.navigateInApp || !packageId || !iflowId) return null;
      const ext = this.options.urlExtension
        ? `/${this.options.urlExtension.replace(/^\/+|\/+$/g, '')}`
        : '';
      const url = `${ext}/shell/design/contentpackage/${encodeURIComponent(
        packageId
      )}/integrationflows/${encodeURIComponent(iflowId)}`;
      const btn = el('button', {
        type: 'button',
        className: 'ih-modal-btn',
        textContent: 'Open Flow',
        style: 'margin-left:auto;',
      });
      btn.addEventListener('click', () => {
        this.options.navigateInApp?.(url);
        this.close();
      });
      return btn;
    };

    const rows = matches.map((m) =>
      el(
        'div',
        { className: 'ih-msg-details-box', style: 'margin-bottom:6px; padding:8px;' },
        el(
          'div',
          { style: 'display:flex; justify-content:space-between; align-items:center; gap:6px; font-weight:700;' },
          el('span', { textContent: `${m.iflowName || m.iflowId} [${m.matchedIn}]` }),
          el('span', { textContent: m.line ? `Line ${m.line}` : m.channelName || '' }),
          openFlowLink(m.iflowId, m.packageId)
        ),
        el('pre', { className: 'ih-logs-code', style: 'margin-top:4px; max-height:120px;', textContent: m.snippet })
      )
    );
    clearAndAppend(this.resultsEl, ...rows);
  }

  public close(): void {
    this.lifecycle.abort();
    this.hostEl.remove();
    if (DeepSearchModal.activeInstance === this) {
      DeepSearchModal.activeInstance = null;
    }
  }
}
