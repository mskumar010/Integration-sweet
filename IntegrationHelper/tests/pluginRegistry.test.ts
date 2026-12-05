// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PluginRegistry } from '../src/plugins/registry';
import { unlockPlugin } from '../src/plugins/builtin/unlock';
import { undeployPlugin } from '../src/plugins/builtin/undeploy';
import { xmlToXsdPlugin } from '../src/plugins/builtin/xmlToXsd';
import { environmentTrafficLightPlugin } from '../src/plugins/builtin/environmentTrafficLight';
import type { TenantContext } from '../src/content/cpi/tenant';

const tenantCtx: TenantContext = {
  host: 'dev-tenant.it-cpi001.cfapps.eu10.hana.ondemand.com',
  tenantId: 'dev-tenant',
  cpiPlatform: 'cf',
  environmentTier: 'DEV',
  environmentColor: '#30d158',
  urlExtension: '',
  runtimePathExtension: '',
  activeArtifactId: 'Order_Flow',
  activeArtifactType: 'IFlow',
  activeRawArtifactType: 'IFlow',
  activePackageId: 'Order_Package',
  runtimeLocationId: 'cloudintegration',
  runtimeLocations: [],
};

describe('PluginRegistry & MVP Builtin Plugins', () => {
  beforeEach(() => {
    const syncStore: Record<string, unknown> = {};
    vi.stubGlobal('chrome', {
      runtime: { id: 'ext-1', lastError: null },
      storage: {
        sync: {
          get: vi.fn((_k, cb) => cb?.(syncStore)),
          set: vi.fn((items, cb) => {
            Object.assign(syncStore, items);
            cb?.();
          }),
        },
        local: {
          get: vi.fn((_k, cb) => cb?.({})),
          set: vi.fn((_items, cb) => cb?.()),
        },
        onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    });
  });

  it('builds CPI-Helper compatible scoped storage paths', () => {
    const reg = new PluginRegistry();
    expect(reg.getStoragePath('etl', 'color', null, tenantCtx)).toBe('etl---color');
    expect(reg.getStoragePath('etl', 'color', 'tenant', tenantCtx)).toBe(
      `etl---${tenantCtx.host}---color`
    );
    expect(reg.getStoragePath('etl', 'mode', 'iflow', tenantCtx)).toBe(
      `etl---${tenantCtx.host}---Order_Flow---mode`
    );
  });

  it('isolates failing plugin hooks without crashing host execution', async () => {
    const reg = new PluginRegistry();
    const toast = vi.fn();
    reg.setUiHosts({ toast });
    reg.register({
      metadataVersion: '1.0.0',
      id: 'broken',
      name: 'Broken',
      version: '1.0.0',
      description: 'Throws in heartbeat',
      defaultActive: true,
      settings: {},
      heartbeat() {
        throw new Error('boom');
      },
      toolbarButton: {
        title: 'Run Broken',
        onClick() {
          throw new Error('toolbar boom');
        },
      },
    });

    await expect(reg.runHeartbeats(tenantCtx)).resolves.toBeUndefined();
    await reg.runToolbarPlugin(reg.getAll()[0]!, tenantCtx);
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('failed'), 'Plugin Error', 'error');
  });

  it('registers and activates the 4 MVP plugins cleanly', async () => {
    const reg = new PluginRegistry();
    [environmentTrafficLightPlugin, unlockPlugin, undeployPlugin, xmlToXsdPlugin].forEach((p) =>
      reg.register(p)
    );

    const activeToolbar = await reg.getActiveToolbarPlugins(tenantCtx);
    const ids = activeToolbar.map((p) => p.id);
    expect(ids).toEqual(['unlock', 'undeploy', 'xmlToXsd']);

    await reg.setPluginActive('unlock', false);
    const afterDisable = await reg.getActiveToolbarPlugins(tenantCtx);
    expect(afterDisable.map((p) => p.id)).toEqual(['undeploy', 'xmlToXsd']);
  });

  it('dispatches messageSidebarButton, messageSidebarContent (with static cache), and resource editor hooks', async () => {
    const reg = new PluginRegistry();
    const onSidebarBtn = vi.fn();
    const onRender = vi.fn(() => {
      const div = document.createElement('div');
      div.textContent = 'Plugin Panel';
      return div;
    });
    const onScript = vi.fn();

    reg.register({
      metadataVersion: '1.0.0',
      id: 'hook-tester',
      name: 'Hook Tester',
      version: '1.0.0',
      description: 'Exercises all CPI Helper hooks',
      defaultActive: true,
      settings: {},
      messageSidebarButton: {
        title: 'Row Action',
        icon: { type: 'text', text: 'ACT' },
        condition: (_ctx, _s, runInfo) => runInfo['Status'] === 'FAILED',
        onClick: onSidebarBtn,
      },
      messageSidebarContent: {
        title: 'Custom Content',
        static: true,
        onRender,
      },
      scriptButton: {
        title: 'Script Action',
        onClick: onScript,
      },
    });

    const failedBtns = await reg.getActiveMessageSidebarButtons(tenantCtx, { Status: 'FAILED' });
    const okBtns = await reg.getActiveMessageSidebarButtons(tenantCtx, { Status: 'COMPLETED' });
    expect(failedBtns).toHaveLength(1);
    expect(okBtns).toHaveLength(0);

    await reg.runMessageSidebarButton(failedBtns[0]!, tenantCtx, { Status: 'FAILED' }, true);
    expect(onSidebarBtn).toHaveBeenCalledTimes(1);

    const content1 = await reg.getActiveMessageSidebarContents(tenantCtx);
    const content2 = await reg.getActiveMessageSidebarContents(tenantCtx);
    expect(content1).toHaveLength(1);
    expect(content2[0]?.node).toBe(content1[0]?.node);
    expect(onRender).toHaveBeenCalledTimes(1);

    const scriptPlugins = await reg.getActiveResourceEditorPlugins('scriptButton', tenantCtx);
    expect(scriptPlugins).toHaveLength(1);
    await reg.runResourceEditorPlugin(scriptPlugins[0]!, 'scriptButton', tenantCtx);
    expect(onScript).toHaveBeenCalledTimes(1);
  });
});
