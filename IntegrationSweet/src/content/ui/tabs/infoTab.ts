/**
 * Info & Quick Operations Tab.
 * Displays real RuntimeArtifactInfo, IntegrationDesigntimeLocks check & Unlock,
 * Undeploy command, active CPI-Helper-compatible toolbar plugins, and jump actions.
 */

import { navigationManager } from '../../../common/navigation';
import { SNIPPETS_SETTING_KEY } from '../../../common/snippetClipboard';
import { storageGet } from '../../../platform/chromeAdapter';
import { loadSnippetsModalModule } from '../../../platform/lazyChunks';
import { triggerExpandPropertiesPane } from '../../cpi/uiQuirks';
import {
  getApplicableResourceHooks,
  pluginRegistry,
  type ResourceEditorHookName,
} from '../../../plugins/registry';
import type { CpiHelperCompatiblePlugin } from '../../../plugins/types';
import { fetchRuntimeArtifactInfo, type RuntimeArtifactInfo } from '../../cpi/tenant';
import { undeployArtifact } from '../../cpi/undeploy';
import { UnlockManager, type LockInfo } from '../../cpi/unlock';
import { clearAndAppend, el } from '../dom';
import type { DrawerTabContext } from './types';

export class InfoTab {
  private container: HTMLElement | null = null;
  private runtimeInfo: RuntimeArtifactInfo | null = null;
  private lockInfo: LockInfo = { isLocked: false };
  private toolbarPlugins: CpiHelperCompatiblePlugin[] = [];
  private resourcePlugins: Array<{ hook: ResourceEditorHookName; plugin: CpiHelperCompatiblePlugin }> = [];
  private snippetsEnabled = false;
  private loading = false;
  private refreshSeq = 0;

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
    const seq = ++this.refreshSeq;
    const ctx = this.host.getTenantContext();
    this.loading = true;
    this.render();

    const artifactId = ctx.activeArtifactId || ctx.activePackageId || '';
    const resourceHooks = getApplicableResourceHooks(ctx);
    const [rtInfo, lock, plugins, syncPrefs, ...resourceHookLists] = await Promise.all([
      ctx.activeArtifactId
        ? fetchRuntimeArtifactInfo(ctx.activeArtifactId, ctx.runtimeLocationId, ctx.urlExtension).catch(() => null)
        : Promise.resolve(null),
      artifactId
        ? UnlockManager.checkLock(artifactId, {
            urlExtension: ctx.urlExtension,
            runtimePathExtension: ctx.runtimePathExtension,
          }).catch(() => ({ isLocked: false }))
        : Promise.resolve({ isLocked: false }),
      pluginRegistry.getActiveToolbarPlugins(ctx).catch(() => []),
      storageGet<Record<string, unknown>>('sync', [SNIPPETS_SETTING_KEY]),
      ...resourceHooks.map((hook) =>
        pluginRegistry.getActiveResourceEditorPlugins(hook, ctx).catch(() => [])
      ),
    ]);

    if (seq !== this.refreshSeq || !this.container) return;

    this.runtimeInfo = rtInfo;
    this.lockInfo = lock;
    this.toolbarPlugins = plugins;
    this.snippetsEnabled = syncPrefs[SNIPPETS_SETTING_KEY] === true;
    this.resourcePlugins = resourceHooks.flatMap((hook, i) =>
      (resourceHookLists[i] || []).map((plugin) => ({ hook, plugin }))
    );
    this.loading = false;
    this.render();
  }

  private async handleUnlock(): Promise<void> {
    const ctx = this.host.getTenantContext();
    const targetId = ctx.activeArtifactId || ctx.activePackageId || '';
    if (!targetId) return;

    const ok = await UnlockManager.releaseLock(targetId, {
      urlExtension: ctx.urlExtension,
      resourceId: this.lockInfo.resourceId,
    });
    if (ok) {
      this.host.showToast('Designtime lock released.', targetId, 'success');
      await this.refresh();
    } else {
      this.host.showToast('No designtime lock found or unlock failed.', 'Unlock', 'warning');
    }
  }

  private async handleUndeploy(): Promise<void> {
    const ctx = this.host.getTenantContext();
    if (!ctx.activeArtifactId) return;

    const res = await undeployArtifact({
      flowId: ctx.activeArtifactId,
      urlExtension: ctx.urlExtension,
      runtimeLocationId: ctx.runtimeLocationId,
      tenantId: this.runtimeInfo?.tenantId,
      artifactUuid: this.runtimeInfo?.id,
    });
    this.host.showToast(res.message, 'Undeploy', res.ok ? 'success' : 'error');
    if (res.ok) await this.refresh();
  }

  public render(): void {
    if (!this.container) return;
    const ctx = this.host.getTenantContext();

    const kv = (label: string, value: string): HTMLElement =>
      el(
        'div',
        { className: 'ih-kv-row' },
        el('span', { className: 'ih-kv-label', textContent: label }),
        el('span', { className: 'ih-kv-value', textContent: value, title: value })
      );

    // Artifact / Tenant Runtime Card
    const infoCard = el(
      'div',
      { className: 'ih-card' },
      el(
        'div',
        { className: 'ih-card-header' },
        el('span', { className: 'ih-card-title', textContent: 'Artifact & Runtime Info' }),
        el('span', { className: 'ih-pill', textContent: this.loading ? 'Refreshing...' : ctx.cpiPlatform.toUpperCase() })
      ),
      kv('Active Artifact', ctx.activeArtifactId || '-'),
      kv('Artifact Type', ctx.activeRawArtifactType || ctx.activeArtifactType),
      kv('Package ID', ctx.activePackageId || '-'),
      kv('Runtime Location', ctx.runtimeLocationId),
      kv('Deploy State', this.runtimeInfo?.deployState || 'Not Deployed / N/A'),
      kv('Version', this.runtimeInfo?.version || '-'),
      kv('Deployed By', this.runtimeInfo?.deployedBy || '-'),
      kv('Deployed On', this.runtimeInfo?.deployedOn || '-'),
      kv('Semantic State', this.runtimeInfo?.semanticState || '-')
    );

    // Operations & Plugins Card
    const opsGrid = el('div', { style: 'display: flex; flex-wrap: wrap; gap: 6px;' });

    if (ctx.activeArtifactId || ctx.activePackageId) {
      const unlockBtn = el('button', {
        type: 'button',
        className: 'ih-btn-secondary',
        textContent: this.lockInfo.isLocked
          ? `Unlock (${this.lockInfo.lockedBy || 'locked'})`
          : 'Check / Unlock',
      });
      unlockBtn.addEventListener('click', () => void this.handleUnlock());
      opsGrid.appendChild(unlockBtn);
    }

    if (ctx.activeArtifactId && this.runtimeInfo?.deployState === 'STARTED') {
      const undeployBtn = el('button', {
        type: 'button',
        className: 'ih-btn-danger',
        textContent: 'Undeploy',
      });
      undeployBtn.addEventListener('click', () => void this.handleUndeploy());
      opsGrid.appendChild(undeployBtn);
    }

    const monitorBtn = el('button', {
      type: 'button',
      className: 'ih-btn-secondary',
      textContent: 'Monitor Messages',
    });
    monitorBtn.addEventListener('click', () => {
      this.host.navigateInApp(
        navigationManager.buildMonitorMessagesUrl({
          artifactId: ctx.activeArtifactId || '',
          urlExtension: ctx.urlExtension,
          runtimeLocationId: ctx.runtimeLocationId,
        })
      );
    });
    opsGrid.appendChild(monitorBtn);

    const manageBtn = el('button', {
      type: 'button',
      className: 'ih-btn-secondary',
      textContent: 'Manage Artifacts',
    });
    manageBtn.addEventListener('click', () => {
      this.host.navigateInApp(
        navigationManager.buildManageContentUrl({
          artifactId: ctx.activeArtifactId || '',
          urlExtension: ctx.urlExtension,
        })
      );
    });
    opsGrid.appendChild(manageBtn);

    const fixPropsBtn = el('button', {
      type: 'button',
      className: 'ih-btn-secondary',
      title: 'Expand SAP iFlow bottom Properties sheet (UI Quirk Fix)',
      textContent: 'Expand Properties',
    });
    fixPropsBtn.addEventListener('click', () => {
      void triggerExpandPropertiesPane();
    });
    opsGrid.appendChild(fixPropsBtn);

    if (this.snippetsEnabled) {
      const snippetsBtn = el('button', {
        type: 'button',
        className: 'ih-btn-secondary',
        textContent: 'Snippets',
      });
      snippetsBtn.addEventListener('click', () => {
        void loadSnippetsModalModule().then(({ SnippetsModal }) =>
          SnippetsModal.open({
            theme: this.host.getTheme(),
            showToast: this.host.showToast,
            onResetGalileiClipboard: () => {
              document.dispatchEvent(new CustomEvent('ih:reset-galilei-clipboard'));
            },
          })
        );
      });
      opsGrid.appendChild(snippetsBtn);
    }

    // Active Plugin Toolbar Buttons
    for (const plugin of this.toolbarPlugins) {
      const pBtn = el('button', {
        type: 'button',
        className: 'ih-btn-primary',
        textContent: plugin.toolbarButton?.title || plugin.name,
        title: plugin.description,
      });
      pBtn.addEventListener('click', () => {
        void pluginRegistry.runToolbarPlugin(plugin, ctx, {
          currentIflowName: this.runtimeInfo?.name || ctx.activeArtifactId,
        });
      });
      opsGrid.appendChild(pBtn);
    }

    for (const { hook, plugin } of this.resourcePlugins) {
      const spec = plugin[hook];
      if (!spec) continue;
      const rBtn = el('button', {
        type: 'button',
        className: 'ih-btn-secondary',
        textContent: spec.title || plugin.name,
        title: `${plugin.name} (${hook})`,
      });
      rBtn.addEventListener('click', () => {
        void pluginRegistry.runResourceEditorPlugin(plugin, hook, ctx, {
          currentIflowName: this.runtimeInfo?.name || ctx.activeArtifactId,
        });
      });
      opsGrid.appendChild(rBtn);
    }

    const opsCard = el(
      'div',
      { className: 'ih-card' },
      el(
        'div',
        { className: 'ih-card-header' },
        el('span', { className: 'ih-card-title', textContent: 'Quick Actions & Plugins' })
      ),
      opsGrid
    );

    clearAndAppend(this.container, infoCard, opsCard);
  }
}
