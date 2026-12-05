/**
 * Settings & MVP Plugin Manager Tab.
 * Manages theme, sidebar startup/auto-refresh preferences, trace keep-alive,
 * failed messages badge, per-host Tenant Customization, and CPI-Helper-compatible plugins.
 */

import { formatBufferedLogs, setLogLevel } from '../../../common/logger';
import { pluginRegistry } from '../../../plugins/registry';
import type { CpiHelperCompatiblePlugin, PluginSettingDefinition } from '../../../plugins/types';
import { SNIPPETS_SETTING_KEY } from '../../../common/snippetClipboard';
import { getManifestVersion, storageGet, storageSet } from '../../../platform/chromeAdapter';
import {
  CPI_TOP_MODE_OPTIONS,
  HOST_COLOR_PRESETS,
  HOST_ICON_COLORS,
} from '../../cpi/branding';
import {
  DEFAULT_HOST_CUSTOMIZATION,
  getHostCustomization,
  saveHostCustomization,
} from '../../cpi/tenant';
import { clearAndAppend, el } from '../dom';
import type { DrawerTabContext } from './types';

export class SettingsTab {
  private container: HTMLElement | null = null;
  private expandedPluginIds = new Set<string>();
  private renderSeq = 0;

  constructor(private readonly host: DrawerTabContext) {}

  public mount(target: HTMLElement): void {
    this.container = target;
    void this.renderAsync();
  }

  public destroy(): void {
    this.container = null;
  }

  private renderToggle(
    label: string,
    checked: boolean,
    onChange: (next: boolean) => Promise<void> | void
  ): HTMLElement {
    const cb = el('input', { type: 'checkbox' }) as HTMLInputElement;
    cb.checked = checked;
    cb.addEventListener('change', () => void onChange(cb.checked));
    return el('label', { className: 'ih-toggle-row' }, el('span', { textContent: label }), cb);
  }

  private renderPluginSettingControl(
    plugin: CpiHelperCompatiblePlugin,
    key: string,
    def: PluginSettingDefinition,
    settings: Record<string, unknown>
  ): HTMLElement | null {
    const ctx = this.host.getTenantContext();
    const path = pluginRegistry.getStoragePath(plugin.id, key, def.scope, ctx);
    const fallbackPath = `${plugin.id}---${key}`;
    const rawVal = settings[path] ?? settings[fallbackPath] ?? def.default;

    if (def.type === 'label') {
      return el('div', {
        textContent: def.text || '',
        style: 'font-size: 11px; color: var(--ih-text-secondary); margin: 4px 0;',
      });
    }

    if (def.type === 'checkbox') {
      return this.renderToggle(def.text || key, Boolean(rawVal), async (next) => {
        await pluginRegistry.setPluginSetting(plugin.id, key, next, def.scope, ctx);
        await this.host.onPluginsChanged();
      });
    }

    if (def.type === 'textinput') {
      const input = el('input', {
        type: 'text',
        className: 'ih-input',
        placeholder: def.placeholder || '',
        value: rawVal !== undefined ? String(rawVal) : '',
      }) as HTMLInputElement;
      input.addEventListener('change', async () => {
        await pluginRegistry.setPluginSetting(plugin.id, key, input.value, def.scope, ctx);
        await this.host.onPluginsChanged();
      });
      return el(
        'label',
        { className: 'ih-field-label' },
        el('span', { textContent: def.text || key }),
        input
      );
    }

    if (def.type === 'select' || def.type === 'radio') {
      const select = el('select', { className: 'ih-select' }) as HTMLSelectElement;
      for (const opt of def.options || []) {
        const optEl = el('option', { value: opt.value, textContent: opt.label }) as HTMLOptionElement;
        if (String(rawVal) === opt.value) optEl.selected = true;
        select.appendChild(optEl);
      }
      select.addEventListener('change', async () => {
        await pluginRegistry.setPluginSetting(plugin.id, key, select.value, def.scope, ctx);
        await this.host.onPluginsChanged();
      });
      return el(
        'label',
        { className: 'ih-field-label' },
        el('span', { textContent: def.text || key }),
        select
      );
    }

    return null;
  }

  public async renderAsync(): Promise<void> {
    if (!this.container) return;
    const seq = ++this.renderSeq;
    const ctx = this.host.getTenantContext();

    const [syncPrefs, localPrefs, hostCust] = await Promise.all([
      storageGet<{
        openMessageSidebarOnStartup?: boolean;
        autoRefreshMessageSidebar?: boolean;
        failedMessagesBadge?: boolean;
        [SNIPPETS_SETTING_KEY]?: boolean;
      }>('sync', [
        'openMessageSidebarOnStartup',
        'autoRefreshMessageSidebar',
        'failedMessagesBadge',
        SNIPPETS_SETTING_KEY,
      ]),
      storageGet<{
        ih_theme?: 'light' | 'dark';
        ih_sap_theme?: string;
        ih_site_dark_mode?: boolean;
        traceKeepAlive?: boolean;
        cpi_top_mode?: string;
      }>('local', [
        'ih_theme',
        'ih_sap_theme',
        'ih_site_dark_mode',
        'traceKeepAlive',
        'cpi_top_mode',
      ]),
      getHostCustomization(ctx.host).catch(() => DEFAULT_HOST_CUSTOMIZATION),
    ]);

    if (seq !== this.renderSeq || !this.container) return;

    // 1. General & Sidebar Preferences
    const themeSelect = el('select', { className: 'ih-select' }) as HTMLSelectElement;
    const currentUiThemeKey =
      (localPrefs.ih_theme || this.host.getTheme()) === 'dark'
        ? 'dark'
        : localPrefs.ih_sap_theme === 'sap_fiori_3'
          ? 'quartz'
          : 'light';
    for (const [val, lbl] of [
      ['light', 'Morning Horizon (Light)'],
      ['dark', 'Evening Horizon (Dark)'],
      ['quartz', 'Quartz Light (SAP Fiori 3)'],
    ] as const) {
      const o = el('option', { value: val, textContent: lbl }) as HTMLOptionElement;
      if (currentUiThemeKey === val) o.selected = true;
      themeSelect.appendChild(o);
    }
    themeSelect.addEventListener('change', async () => {
      const val = themeSelect.value;
      const drawerTheme: 'light' | 'dark' = val === 'dark' ? 'dark' : 'light';
      const sapTheme =
        val === 'dark'
          ? 'sap_horizon_dark'
          : val === 'quartz'
            ? 'sap_fiori_3'
            : 'sap_horizon';
      await storageSet('local', { ih_theme: drawerTheme, ih_sap_theme: sapTheme });
      this.host.setTheme(drawerTheme);
      this.host.onThemeChanged(drawerTheme);
    });

    const topModeSelect = el('select', { className: 'ih-select' }) as HTMLSelectElement;
    const currentTopMode = String(localPrefs.cpi_top_mode || '300');
    for (const opt of CPI_TOP_MODE_OPTIONS) {
      const o = el('option', { value: opt.value, textContent: opt.label }) as HTMLOptionElement;
      if (currentTopMode === opt.value) o.selected = true;
      topModeSelect.appendChild(o);
    }
    topModeSelect.addEventListener('change', async () => {
      await storageSet('local', { cpi_top_mode: topModeSelect.value });
      this.host.showToast(`RunSteps first-page limit set to ${topModeSelect.value}.`, 'Trace Page Size', 'success');
    });

    const generalCard = el(
      'div',
      { className: 'ih-card' },
      el('div', { className: 'ih-card-header' }, el('span', { className: 'ih-card-title', textContent: 'Behavior & Theme' })),
      el('label', { className: 'ih-field-label' }, el('span', { textContent: 'Drawer Theme' }), themeSelect),
      this.renderToggle('Apply Dark Mode to SAP UI & BPMN Canvas', localPrefs.ih_site_dark_mode !== false, async (v) => {
        await storageSet('local', { ih_site_dark_mode: v });
        document.dispatchEvent(new CustomEvent('ih:theme-changed', { detail: { theme: this.host.getTheme() } }));
      }),
      el('label', { className: 'ih-field-label' }, el('span', { textContent: 'Trace RunSteps First Page ($top)' }), topModeSelect),
      this.renderToggle('Open drawer automatically on iFlows', syncPrefs.openMessageSidebarOnStartup !== false, async (v) => {
        await storageSet('sync', { openMessageSidebarOnStartup: v });
      }),
      this.renderToggle('Auto-refresh Messages list', syncPrefs.autoRefreshMessageSidebar !== false, async (v) => {
        await storageSet('sync', { autoRefreshMessageSidebar: v });
      }),
      this.renderToggle('Keep TRACE active (~10m auto-renew)', localPrefs.traceKeepAlive !== false, async (v) => {
        await storageSet('local', { traceKeepAlive: v });
      }),
      this.renderToggle('Show Failed Messages badge (1h)', syncPrefs.failedMessagesBadge !== false, async (v) => {
        await storageSet('sync', { failedMessagesBadge: v });
      }),
      this.renderToggle('Enable iFlow Snippets (Experimental)', syncPrefs[SNIPPETS_SETTING_KEY] === true, async (v) => {
        await storageSet('sync', { [SNIPPETS_SETTING_KEY]: v });
        await this.host.onPluginsChanged();
      })
    );

    // 2. Per-Host Tenant Customization
    const titleInput = el('input', {
      type: 'text',
      className: 'ih-input',
      value: hostCust.title || '',
      placeholder: 'PROD - $iflow.name',
    }) as HTMLInputElement;
    const colorInput = el('input', {
      type: 'color',
      className: 'ih-input',
      value: hostCust.color || '#2185d0',
      style: 'height: 30px; padding: 2px; flex: 1;',
    }) as HTMLInputElement;
    const colorResetBtn = el('button', {
      type: 'button',
      className: 'ih-btn-secondary',
      textContent: 'Reset',
      title: 'Reset to default blue',
    });
    colorResetBtn.addEventListener('click', () => {
      colorInput.value = DEFAULT_HOST_CUSTOMIZATION.color;
    });
    const presetRow = el('div', { style: 'display:flex; gap:4px; flex-wrap:wrap; margin:4px 0;' });
    for (const preset of HOST_COLOR_PRESETS) {
      const swatch = el('button', {
        type: 'button',
        title: preset.label,
        style: `width:18px;height:18px;border-radius:4px;border:1px solid var(--ih-border);background:${preset.hex};cursor:pointer;padding:0;`,
      });
      swatch.addEventListener('click', () => {
        colorInput.value = preset.hex;
      });
      presetRow.appendChild(swatch);
    }

    const iconSelect = el('select', { className: 'ih-select' }) as HTMLSelectElement;
    for (const [key, meta] of Object.entries(HOST_ICON_COLORS)) {
      const opt = el('option', { value: key, textContent: meta.label }) as HTMLOptionElement;
      if ((hostCust.icon || 'default') === key) opt.selected = true;
      iconSelect.appendChild(opt);
    }

    const effectiveCount = hostCust.count || hostCust.maxcount || 20;
    const countInput = el('input', {
      type: 'number',
      className: 'ih-input',
      value: String(effectiveCount),
      min: '5',
      max: '50',
    }) as HTMLInputElement;

    const logLevelSelect = el('select', { className: 'ih-select' }) as HTMLSelectElement;
    for (const [val, lbl] of [
      ['warn', 'Warning (Default)'],
      ['info', 'Info'],
      ['debug', 'Debug (Verbose)'],
      ['error', 'Errors Only'],
      ['silent', 'Silent'],
    ] as const) {
      const opt = el('option', { value: val, textContent: lbl }) as HTMLOptionElement;
      if ((hostCust.loglevel || 'warn') === val) opt.selected = true;
      logLevelSelect.appendChild(opt);
    }

    const saveHostBtn = el('button', {
      type: 'button',
      className: 'ih-btn-primary',
      textContent: 'Save Host Settings',
    });
    saveHostBtn.addEventListener('click', async () => {
      const clampedCount = Math.max(5, Math.min(50, Number(countInput.value) || 20));
      setLogLevel(logLevelSelect.value);
      await saveHostCustomization(ctx.host, {
        title: titleInput.value.trim() || 'Cloud Integration',
        color: colorInput.value,
        icon: iconSelect.value,
        loglevel: logLevelSelect.value,
        count: clampedCount,
        maxcount: clampedCount,
      });
      await this.host.onPluginsChanged();
      this.host.showToast('Tenant customization saved.', ctx.host, 'success');
    });

    const downloadLogsBtn = el('button', {
      type: 'button',
      className: 'ih-btn-secondary',
      textContent: 'Download Debug Logs',
      title: 'Download buffered Integration Sweet diagnostic logs',
    });
    downloadLogsBtn.addEventListener('click', () => {
      const text = formatBufferedLogs() || 'No buffered logs at current log level.';
      const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `integration-sweet-logs-${Date.now()}.txt`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    });

    const tenantCard = el(
      'div',
      { className: 'ih-card' },
      el('div', { className: 'ih-card-header' }, el('span', { className: 'ih-card-title', textContent: `Tenant (${ctx.host})` })),
      el('label', { className: 'ih-field-label' }, el('span', { textContent: 'Tab Title Pattern ($iflow.name / $name)' }), titleInput),
      el(
        'label',
        { className: 'ih-field-label' },
        el('span', { textContent: 'Accent / Stripe Color' }),
        el('div', { style: 'display:flex; gap:6px; align-items:center;' }, colorInput, colorResetBtn),
        presetRow
      ),
      el('label', { className: 'ih-field-label' }, el('span', { textContent: 'Tab Favicon Badge' }), iconSelect),
      el('label', { className: 'ih-field-label' }, el('span', { textContent: 'Messages to Display (5-50)' }), countInput),
      el('label', { className: 'ih-field-label' }, el('span', { textContent: 'Extension Log Level' }), logLevelSelect),
      el('div', { style: 'display:flex; gap:6px; flex-wrap:wrap; margin-top:4px;' }, saveHostBtn, downloadLogsBtn)
    );

    // 3. Native CPI-Helper Compatible Plugins
    const pluginsCard = el(
      'div',
      { className: 'ih-card' },
      el(
        'div',
        { className: 'ih-card-header' },
        el('span', { className: 'ih-card-title', textContent: 'Plugins (CPI Helper Compatible)' }),
        el('span', { className: 'ih-pill', textContent: String(pluginRegistry.getAll().length) })
      )
    );

    for (const plugin of pluginRegistry.getAll()) {
      const active = await pluginRegistry.isPluginActive(plugin);
      const settings = await pluginRegistry.getPluginSettings(plugin);

      const cb = el('input', { type: 'checkbox' }) as HTMLInputElement;
      cb.checked = active;
      cb.addEventListener('change', async () => {
        await pluginRegistry.setPluginActive(plugin.id, cb.checked);
        await this.host.onPluginsChanged();
        void this.renderAsync();
      });

      const hasSettings = Object.keys(plugin.settings || {}).length > 0;
      const expandBtn = hasSettings
        ? el('button', {
            type: 'button',
            className: 'ih-action-icon-btn',
            title: 'Configure plugin settings',
            textContent: this.expandedPluginIds.has(plugin.id) ? '▾' : '▸',
          })
        : null;
      expandBtn?.addEventListener('click', () => {
        if (this.expandedPluginIds.has(plugin.id)) {
          this.expandedPluginIds.delete(plugin.id);
        } else {
          this.expandedPluginIds.add(plugin.id);
        }
        void this.renderAsync();
      });

      const row = el(
        'div',
        { className: 'ih-kv-row' },
        el(
          'div',
          { style: 'min-width:0; flex:1;' },
          el('div', { textContent: plugin.name, style: 'font-weight: 600;' }),
          el('div', {
            textContent: `${plugin.version} · ${plugin.description}`,
            style: 'font-size: 10.5px; color: var(--ih-text-muted);',
          })
        ),
        expandBtn,
        cb
      );
      pluginsCard.appendChild(row);

      if (hasSettings && this.expandedPluginIds.has(plugin.id)) {
        const subBox = el('div', {
          style: 'padding: 6px 8px; margin: 4px 0 6px; border-left: 2px solid var(--ih-accent); background: var(--ih-bg-primary); border-radius: 4px;',
        });
        for (const [k, def] of Object.entries(plugin.settings)) {
          const ctrl = this.renderPluginSettingControl(plugin, k, def, settings);
          if (ctrl) subBox.appendChild(ctrl);
        }
        pluginsCard.appendChild(subBox);
      }
    }

    const aboutCard = el(
      'div',
      { className: 'ih-card' },
      el('div', { className: 'ih-card-header' }, el('span', { className: 'ih-card-title', textContent: 'About Integration Sweet' }), el('span', { className: 'ih-pill', textContent: `v${getManifestVersion()}` })),
      el('div', {
        textContent: 'SAP Cloud Integration / Integration Suite Developer Companion (GNU GPLv3).',
        style: 'font-size: 11px; color: var(--ih-text-secondary); margin-bottom: 4px;',
      }),
      el('div', {
        textContent: 'Privacy: Zero external telemetry. All requests run strictly against your active SAP tenant.',
        style: 'font-size: 11px; color: var(--ih-success);',
      })
    );

    clearAndAppend(this.container, generalCard, tenantCard, pluginsCard, aboutCard);
  }
}
