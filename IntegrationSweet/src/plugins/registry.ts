/**
 * Native CPI Helper Plugin Registry & Compatibility Engine.
 * - Preserves CPI Helper's `${plugin.id}---${scope}---${key}` storage contract.
 * - Executes every plugin hook inside an error boundary (safePluginCall).
 * - Renders Shadow DOM plugin modals/settings without global Fomantic UI injection.
 * - MV3 CSP compliant (zero eval / remote scripts).
 */

import type { TenantContext } from '../content/cpi/tenant';
import { logger } from '../common/logger';
import { onStorageChanged, storageGet, storageSet } from '../platform/chromeAdapter';
import type {
  CpiHelperCompatiblePlugin,
  PluginHelperContext,
  PluginSettingScope,
  PluginSettingsMap,
} from './types';

export type ResourceEditorHookName =
  | 'scriptButton'
  | 'scriptCollectionButton'
  | 'xsltButton'
  | 'messageMappingButton';

/** Maps the open SAP CPI artifact type/URL to matching resource-editor plugin hooks. */
export function getApplicableResourceHooks(
  ctx: Pick<TenantContext, 'activeRawArtifactType'>,
  url?: string
): ResourceEditorHookName[] {
  const rawType = (ctx.activeRawArtifactType || '').trim();
  const href = url ?? (typeof window !== 'undefined' ? window.location.href : '');

  if (rawType === 'Script' || /\/resources\/script\//i.test(href)) {
    return ['scriptButton'];
  }
  if (rawType === 'Script_Collection' || rawType === 'Script Collection' || /\/scriptcollections?\//i.test(href)) {
    return ['scriptCollectionButton'];
  }
  if (rawType === 'XSLT' || /\/resources\/mapping\/[^/?#]+\.xslt\b/i.test(href)) {
    return ['xsltButton'];
  }
  if (
    rawType === 'M_Mapping' ||
    rawType === 'Message_Mapping' ||
    /\/messagemappings?\//i.test(href) ||
    /\/resources\/mapping\/[^/?#]+\.mmap\b/i.test(href)
  ) {
    return ['messageMappingButton'];
  }
  return [];
}

export interface ActiveMessageSidebarContentEntry {
  plugin: CpiHelperCompatiblePlugin;
  title: string;
  node: Node;
}

export class PluginRegistry {
  private plugins: CpiHelperCompatiblePlugin[] = [];
  private settingsSnapshot: Record<string, unknown> | null = null;
  private snapshotTs = 0;
  private heartbeatRunning = false;
  private staticSidebarNodes = new Map<string, Node | null>();
  private popupHost: ((content: Node | string, title: string, opts?: { fullscreen?: boolean }) => void) | null = null;
  private toastHost: ((msg: string, title?: string, type?: 'info' | 'success' | 'warning' | 'error') => void) | null = null;
  private stopStorageListener: (() => void) | null = null;

  constructor() {
    this.stopStorageListener = onStorageChanged((_changes, area) => {
      if (area === 'sync' || area === 'local') {
        this.settingsSnapshot = null;
      }
    });
  }

  public register(plugin: CpiHelperCompatiblePlugin): void {
    if (!plugin.id) {
      logger.warn('[PluginRegistry] Ignoring plugin without id');
      return;
    }
    const existing = this.plugins.findIndex((p) => p.id === plugin.id);
    if (existing >= 0) {
      this.plugins[existing] = plugin;
    } else {
      this.plugins.push(plugin);
    }
  }

  public getAll(): readonly CpiHelperCompatiblePlugin[] {
    return this.plugins;
  }

  public setUiHosts(hosts: {
    popup?: (content: Node | string, title: string, opts?: { fullscreen?: boolean }) => void;
    toast?: (msg: string, title?: string, type?: 'info' | 'success' | 'warning' | 'error') => void;
  }): void {
    if (hosts.popup) this.popupHost = hosts.popup;
    if (hosts.toast) this.toastHost = hosts.toast;
  }

  public getStoragePath(
    pluginId: string,
    key: string,
    scope: PluginSettingScope = null,
    ctx?: Pick<TenantContext, 'host' | 'activeArtifactId'>
  ): string {
    const tenantPart =
      (scope === 'tenant' || scope === 'iflow') && ctx?.host ? `${ctx.host}---` : '';
    const flowPart =
      scope === 'iflow' && ctx?.activeArtifactId ? `${ctx.activeArtifactId}---` : '';
    return `${pluginId}---${tenantPart}${flowPart}${key}`;
  }

  private async getSnapshot(): Promise<Record<string, unknown>> {
    if (!this.settingsSnapshot || Date.now() - this.snapshotTs > 1000) {
      this.snapshotTs = Date.now();
      this.settingsSnapshot = await storageGet<Record<string, unknown>>('sync', null);
    }
    return this.settingsSnapshot;
  }

  public async isPluginActive(plugin: CpiHelperCompatiblePlugin): Promise<boolean> {
    const snap = await this.getSnapshot();
    const key = `${plugin.id}---isActive`;
    if (snap[key] === undefined) {
      return Boolean(plugin.defaultActive);
    }
    return snap[key] === true;
  }

  public async setPluginActive(pluginId: string, active: boolean): Promise<void> {
    await storageSet('sync', { [`${pluginId}---isActive`]: active });
    this.settingsSnapshot = null;
  }

  public async getPluginSettings(plugin: CpiHelperCompatiblePlugin): Promise<PluginSettingsMap> {
    const snap = await this.getSnapshot();
    const out: PluginSettingsMap = {};
    for (const [k, v] of Object.entries(snap)) {
      if (k.startsWith(`${plugin.id}---`)) {
        out[k] = v;
      }
    }
    // Fill defaults when unset
    for (const [key, def] of Object.entries(plugin.settings || {})) {
      const prefixed = `${plugin.id}---${key}`;
      if (out[prefixed] === undefined && def.default !== undefined) {
        out[prefixed] = def.default;
      }
    }
    return out;
  }

  public async setPluginSetting(
    pluginId: string,
    key: string,
    value: unknown,
    scope: PluginSettingScope = null,
    ctx?: Pick<TenantContext, 'host' | 'activeArtifactId'>
  ): Promise<void> {
    const path = this.getStoragePath(pluginId, key, scope, ctx);
    await storageSet('sync', { [path]: value });
    this.settingsSnapshot = null;
  }

  public buildContext(
    tenantCtx: TenantContext,
    extras?: { currentIflowName?: string | null; refreshMessages?: () => void }
  ): PluginHelperContext {
    return {
      tenant: tenantCtx.host,
      integrationFlowId: tenantCtx.activeArtifactId || '',
      currentArtifactId: tenantCtx.activeArtifactId,
      currentArtifactType: tenantCtx.activeRawArtifactType || tenantCtx.activeArtifactType,
      currentIflowId: tenantCtx.activeArtifactType === 'IFlow' ? tenantCtx.activeArtifactId : null,
      currentIflowName: extras?.currentIflowName ?? tenantCtx.activeArtifactId,
      currentPackageId: tenantCtx.activePackageId,
      urlExtension: tenantCtx.urlExtension,
      runtimePathExtension: tenantCtx.runtimePathExtension,
      runtimeLocationId: tenantCtx.runtimeLocationId,
      cpiPlatform: tenantCtx.cpiPlatform,
      functions: {
        popup: (content, header, opts) => {
          this.popupHost?.(content, header, opts);
        },
        toast: (msg, title, type = 'info') => {
          this.toastHost?.(msg, title, type);
        },
        refreshMessages: extras?.refreshMessages,
      },
    };
  }

  public async runHeartbeats(tenantCtx: TenantContext): Promise<void> {
    if (this.heartbeatRunning) return;
    this.heartbeatRunning = true;
    try {
      const helperCtx = this.buildContext(tenantCtx);
      for (const plugin of this.plugins) {
        if (!plugin.heartbeat) continue;
        if (!(await this.isPluginActive(plugin))) continue;
        const settings = await this.getPluginSettings(plugin);
        try {
          await plugin.heartbeat(helperCtx, settings);
        } catch (err) {
          logger.warn(`[PluginRegistry] plugin ${plugin.id} heartbeat failed:`, err);
        }
      }
    } finally {
      this.heartbeatRunning = false;
    }
  }

  public async getActiveToolbarPlugins(tenantCtx: TenantContext): Promise<CpiHelperCompatiblePlugin[]> {
    const helperCtx = this.buildContext(tenantCtx);
    const active: CpiHelperCompatiblePlugin[] = [];
    for (const plugin of this.plugins) {
      if (!plugin.toolbarButton?.onClick) continue;
      if (!(await this.isPluginActive(plugin))) continue;
      if (plugin.toolbarButton.condition) {
        try {
          if (!plugin.toolbarButton.condition(helperCtx)) continue;
        } catch {
          continue;
        }
      }
      active.push(plugin);
    }
    return active;
  }

  public async runToolbarPlugin(
    plugin: CpiHelperCompatiblePlugin,
    tenantCtx: TenantContext,
    extras?: { currentIflowName?: string | null; refreshMessages?: () => void }
  ): Promise<void> {
    if (!plugin.toolbarButton?.onClick) return;
    const helperCtx = this.buildContext(tenantCtx, extras);
    const settings = await this.getPluginSettings(plugin);
    try {
      await plugin.toolbarButton.onClick(helperCtx, settings);
    } catch (err) {
      logger.error(`[PluginRegistry] plugin ${plugin.id} toolbarButton.onClick failed:`, err);
      this.toastHost?.(`Plugin "${plugin.name}" failed.`, 'Plugin Error', 'error');
    }
  }

  public clearMessageSidebarContentCache(): void {
    this.staticSidebarNodes.clear();
  }

  public async getActiveMessageSidebarButtons(
    tenantCtx: TenantContext,
    runInfo: Record<string, unknown>,
    extras?: { currentIflowName?: string | null; refreshMessages?: () => void }
  ): Promise<CpiHelperCompatiblePlugin[]> {
    const helperCtx = this.buildContext(tenantCtx, extras);
    const active: CpiHelperCompatiblePlugin[] = [];
    for (const plugin of this.plugins) {
      const btn = plugin.messageSidebarButton;
      if (!btn?.onClick) continue;
      if (!(await this.isPluginActive(plugin))) continue;
      const settings = await this.getPluginSettings(plugin);
      if (btn.condition) {
        try {
          if (!btn.condition(helperCtx, settings, runInfo)) continue;
        } catch {
          continue;
        }
      }
      active.push(plugin);
    }
    return active;
  }

  public async runMessageSidebarButton(
    plugin: CpiHelperCompatiblePlugin,
    tenantCtx: TenantContext,
    runInfo: Record<string, unknown>,
    active: boolean,
    extras?: { currentIflowName?: string | null; refreshMessages?: () => void }
  ): Promise<void> {
    const btn = plugin.messageSidebarButton;
    if (!btn?.onClick) return;
    const helperCtx = this.buildContext(tenantCtx, extras);
    const settings = await this.getPluginSettings(plugin);
    try {
      await btn.onClick(helperCtx, settings, runInfo, active);
    } catch (err) {
      logger.error(`[PluginRegistry] plugin ${plugin.id} messageSidebarButton failed:`, err);
      this.toastHost?.(`Plugin "${plugin.name}" failed.`, 'Plugin Error', 'error');
    }
  }

  public async getActiveMessageSidebarContents(
    tenantCtx: TenantContext,
    extras?: { currentIflowName?: string | null; refreshMessages?: () => void }
  ): Promise<ActiveMessageSidebarContentEntry[]> {
    const helperCtx = this.buildContext(tenantCtx, extras);
    const results: ActiveMessageSidebarContentEntry[] = [];
    for (const plugin of this.plugins) {
      const spec = plugin.messageSidebarContent;
      if (!spec?.onRender) continue;
      if (!(await this.isPluginActive(plugin))) continue;
      if (spec.condition) {
        try {
          if (!spec.condition(helperCtx)) continue;
        } catch {
          continue;
        }
      }
      if (spec.static && this.staticSidebarNodes.has(plugin.id)) {
        const cached = this.staticSidebarNodes.get(plugin.id);
        if (cached) {
          results.push({ plugin, title: spec.title || plugin.name, node: cached });
        }
        continue;
      }
      const settings = await this.getPluginSettings(plugin);
      try {
        const node = await spec.onRender(helperCtx, settings);
        if (spec.static) {
          this.staticSidebarNodes.set(plugin.id, node ?? null);
        }
        if (node) {
          results.push({ plugin, title: spec.title || plugin.name, node });
        }
      } catch (err) {
        logger.error(`[PluginRegistry] plugin ${plugin.id} messageSidebarContent failed:`, err);
      }
    }
    return results;
  }

  public async getActiveResourceEditorPlugins(
    hookType: ResourceEditorHookName,
    tenantCtx: TenantContext,
    extras?: { currentIflowName?: string | null; refreshMessages?: () => void }
  ): Promise<CpiHelperCompatiblePlugin[]> {
    const helperCtx = this.buildContext(tenantCtx, extras);
    const active: CpiHelperCompatiblePlugin[] = [];
    for (const plugin of this.plugins) {
      const spec = plugin[hookType];
      if (!spec?.onClick) continue;
      if (!(await this.isPluginActive(plugin))) continue;
      const settings = await this.getPluginSettings(plugin);
      if (spec.condition) {
        try {
          if (!spec.condition(helperCtx, settings)) continue;
        } catch {
          continue;
        }
      }
      active.push(plugin);
    }
    return active;
  }

  public async runResourceEditorPlugin(
    plugin: CpiHelperCompatiblePlugin,
    hookType: ResourceEditorHookName,
    tenantCtx: TenantContext,
    extras?: { currentIflowName?: string | null; refreshMessages?: () => void }
  ): Promise<void> {
    const spec = plugin[hookType];
    if (!spec?.onClick) return;
    const helperCtx = this.buildContext(tenantCtx, extras);
    const settings = await this.getPluginSettings(plugin);
    try {
      await spec.onClick(helperCtx, settings);
    } catch (err) {
      logger.error(`[PluginRegistry] plugin ${plugin.id} ${hookType}.onClick failed:`, err);
      this.toastHost?.(`Plugin "${plugin.name}" failed.`, 'Plugin Error', 'error');
    }
  }

  public destroy(): void {
    this.stopStorageListener?.();
    this.stopStorageListener = null;
    this.staticSidebarNodes.clear();
  }
}

export const pluginRegistry = new PluginRegistry();
