// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DeepSearchEngine, isSensitiveKeyName, redactSensitiveText } from '../src/services/deepSearchEngine';
import { ConverterModal } from '../src/content/ui/converterModal';
import { IntegrationDrawer } from '../src/content/ui/drawer';
import { DeepSearchModal } from '../src/content/ui/deepSearchModal';
import { initPopup } from '../src/popup/popup';
import { CpiApiClient } from '../src/content/cpi/api';
import { KeystoreMonitor } from '../src/content/cpi/keystoreMonitor';
import { TraceManager } from '../src/content/cpi/traceManager';
import { addRuntimeMessageListener, isValidExtensionSender } from '../src/platform/chromeAdapter';
import { SettingsTab } from '../src/content/ui/tabs/settingsTab';
import { InfoTab } from '../src/content/ui/tabs/infoTab';
import { RecentTab } from '../src/content/ui/tabs/recentTab';
import { RuntimeTab } from '../src/content/ui/tabs/runtimeTab';
import type { DrawerTabContext } from '../src/content/ui/tabs/types';

function createMockTabContext(overrides: Partial<DrawerTabContext> = {}): DrawerTabContext {
  return {
    getTenantContext: () => ({
      host: 'dev-tenant.integrationsuite.cfapps.eu10.hana.ondemand.com',
      tenantId: 'dev-tenant',
      cpiPlatform: 'cf',
      environmentTier: 'DEV',
      environmentColor: '#30d158',
      urlExtension: '',
      runtimePathExtension: '',
      activeArtifactId: 'Order_Sync_Flow',
      activeArtifactType: 'IFlow',
      activeRawArtifactType: 'IFlow',
      activePackageId: 'Order_Pkg',
      runtimeLocationId: 'cloudintegration',
      runtimeLocations: [
        { id: 'cloudintegration', state: 'ACTIVE', type: 'Cloud Integration', typeId: 'CPICLOUD' },
      ],
    }),
    getTheme: () => 'light',
    setTheme: vi.fn(),
    navigateInApp: vi.fn(),
    showToast: vi.fn(),
    showPopup: vi.fn(),
    onRuntimeChanged: vi.fn(async () => {}),
    onThemeChanged: vi.fn(),
    onPluginsChanged: vi.fn(async () => {}),
    ...overrides,
  };
}

describe('Phase 1 Audit Fixes & Previously Untested Modules', () => {
  beforeEach(() => {
    CpiApiClient.clearCsrfCache();
    KeystoreMonitor.clearCache();
    TraceManager.stopKeepAlive(true);
    const localStore: Record<string, unknown> = {};
    const syncStore: Record<string, unknown> = {};
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ d: { results: [] } }), { status: 200, headers: { 'x-csrf-token': 'tok-1' } }))
    );
    vi.stubGlobal('chrome', {
      runtime: {
        id: 'test-ext-id',
        lastError: null,
        getManifest: () => ({ name: 'Integration Sweet', version: '1.0.4', manifest_version: 3 }),
        getURL: (p: string) => `chrome-extension://test-ext-id/${p}`,
        onInstalled: { addListener: vi.fn() },
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
      storage: {
        local: {
          get: vi.fn((keys, cb) => {
            if (!keys) return cb?.({ ...localStore });
            const arr = Array.isArray(keys) ? keys : [keys];
            const res: Record<string, unknown> = {};
            arr.forEach((k) => { if (localStore[k] !== undefined) res[k] = localStore[k]; });
            cb?.(res);
          }),
          set: vi.fn((items, cb) => {
            Object.assign(localStore, items);
            cb?.();
          }),
          remove: vi.fn((keys, cb) => {
            const arr = Array.isArray(keys) ? keys : [keys];
            arr.forEach((k) => { delete localStore[k]; });
            cb?.();
          }),
        },
        sync: {
          get: vi.fn((keys, cb) => {
            if (!keys) return cb?.({ ...syncStore });
            const arr = Array.isArray(keys) ? keys : [keys];
            const res: Record<string, unknown> = {};
            arr.forEach((k) => { if (syncStore[k] !== undefined) res[k] = syncStore[k]; });
            cb?.(res);
          }),
          set: vi.fn((items, cb) => {
            Object.assign(syncStore, items);
            cb?.();
          }),
        },
        onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
      },
      tabs: {
        query: vi.fn(async () => []),
        sendMessage: vi.fn((_id, _msg, cb) => cb?.(undefined)),
      },
    });
  });

  afterEach(() => {
    ConverterModal.closeActive();
    DeepSearchModal.closeActive();
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('popup.ts awaits toggle-drawer IPC and shows RELOAD TAB prompt when content script is unreachable', async () => {
    document.body.innerHTML = `
      <span id="popup-status">ACTIVE</span>
      <span id="tenant-host"></span>
      <span id="tenant-tier"></span>
      <span id="active-flow"></span>
      <button id="btn-toggle-drawer"></button>
      <p id="popup-hint"></p>
      <span id="popup-version"></span>
    `;

    const closeSpy = vi.spyOn(window, 'close').mockImplementation(() => {});
    const sendMessageMock = vi.fn((_tabId, _msg, cb) => cb?.(null));
    vi.stubGlobal('chrome', {
      runtime: { id: 'test-ext-id', lastError: { message: 'Could not establish connection.' }, getManifest: () => ({ version: '1.0.4' }) },
      tabs: {
        query: vi.fn(async () => [
          {
            id: 99,
            url: 'https://dev.integrationsuite.cfapps.eu10.hana.ondemand.com/shell/design/contentpackage/P/integrationflows/FlowA',
          },
        ]),
        sendMessage: sendMessageMock,
      },
    });

    await initPopup();
    const btn = document.getElementById('btn-toggle-drawer') as HTMLButtonElement;
    btn.click();
    await new Promise((r) => setTimeout(r, 10));

    expect(closeSpy).not.toHaveBeenCalled();
    expect(document.getElementById('popup-status')?.textContent).toBe('RELOAD TAB');
    expect(document.getElementById('popup-hint')?.textContent).toContain('Refresh this SAP page');

    // Now return { ok: true } -> closes popup cleanly
    sendMessageMock.mockImplementation((_tabId, _msg, cb) => {
      (chrome.runtime as { lastError: unknown }).lastError = null;
      cb?.({ ok: true });
    });
    btn.click();
    await new Promise((r) => setTimeout(r, 10));
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });

  it('background worker initializes ih_theme/ih_layout_mode and rejects foreign senders', async () => {
    let installedCb: ((d: { reason: string }) => void) | undefined;
    let messageCb: ((m: unknown, s: chrome.runtime.MessageSender, r: (res: unknown) => void) => boolean) | undefined;
    const setMock = vi.fn();

    vi.stubGlobal('chrome', {
      runtime: {
        id: 'ext-own',
        getManifest: () => ({ name: 'Integration Sweet', version: '1.0.4', manifest_version: 3 }),
        onInstalled: { addListener: vi.fn((fn) => { installedCb = fn; }) },
        onMessage: { addListener: vi.fn((fn) => { messageCb = fn; }), removeListener: vi.fn() },
      },
      storage: {
        local: { get: vi.fn((_k, cb) => cb?.({})), set: setMock },
      },
    });

    vi.resetModules();
    await import('../src/background/index');

    installedCb?.({ reason: 'install' });
    expect(setMock).toHaveBeenCalledWith({ ih_theme: 'light', ih_layout_mode: 'dock' });

    const foreignReply = vi.fn();
    messageCb?.({ type: 'ping' }, { id: 'foreign-ext' }, foreignReply);
    expect(foreignReply).toHaveBeenCalledWith({ success: false, error: 'Unauthorized sender' });

    const validReply = vi.fn();
    messageCb?.({ type: 'ping' }, { id: 'ext-own' }, validReply);
    expect(validReply).toHaveBeenCalledWith(
      expect.objectContaining({ success: true, payload: expect.objectContaining({ alive: true }) })
    );
  });

  it('chromeAdapter validates sender identity and drops malformed runtime messages', () => {
    expect(isValidExtensionSender({ id: 'test-ext-id' })).toBe(true);
    expect(isValidExtensionSender({ id: 'attacker-ext-id' })).toBe(false);

    let registered: ((m: unknown, s: chrome.runtime.MessageSender, r: (res: unknown) => void) => boolean) | undefined;
    (chrome.runtime.onMessage.addListener as ReturnType<typeof vi.fn>).mockImplementation((fn) => {
      registered = fn;
    });

    const inner = vi.fn();
    const stop = addRuntimeMessageListener(inner);
    const sendResponse = vi.fn();
    registered?.({ type: 'toggle-drawer' }, { id: 'attacker' }, sendResponse);
    expect(inner).not.toHaveBeenCalled();
    expect(sendResponse).toHaveBeenCalledWith({ success: false, error: 'Unauthorized or invalid message' });
    stop();
  });

  it('DeepSearchEngine redacts sensitive credentials in properties and XML snippets', () => {
    expect(isSensitiveKeyName('oauthClientSecret')).toBe(true);
    expect(isSensitiveKeyName('address')).toBe(false);
    expect(redactSensitiveText('https://user1:SuperSecret99@sftp.example.com/in')).toBe(
      'https://user1:[REDACTED]@sftp.example.com/in'
    );

    const engine = new DeepSearchEngine();
    engine.indexIFlow({
      id: 'SecureFlow',
      name: 'Secure Flow',
      xmlContent: `<bpmn2:definitions xmlns:bpmn2="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:ifl="http:///com.sap.ifl.model/Ifl.xsd">
        <bpmn2:collaboration><bpmn2:messageFlow id="MF1" name="SFTP_Out" sourceRef="A" targetRef="B">
          <bpmn2:extensionElements>
            <ifl:property key="ComponentType" value="SFTP"/>
            <ifl:property key="direction" value="Receiver"/>
            <ifl:property key="password" value="MyTopSecretPass123"/>
            <ifl:property key="address" value="https://svc:TopSecret@host.local/path?token=abc123"/>
          </bpmn2:extensionElements>
        </bpmn2:messageFlow></bpmn2:collaboration>
      </bpmn2:definitions>`,
    });

    const propMatches = engine.searchFullText('MyTopSecretPass123');
    expect(propMatches.some((m) => m.matchedIn === 'property' && m.snippet.includes('[REDACTED]'))).toBe(true);
    expect(propMatches.some((m) => m.matchedIn === 'property' && m.snippet.includes('MyTopSecretPass123'))).toBe(false);

    const urlMatches = engine.searchFullText('host.local');
    expect(urlMatches.some((m) => m.snippet.includes('TopSecret') || m.snippet.includes('abc123'))).toBe(false);
    expect(urlMatches.some((m) => m.snippet.includes('[REDACTED]'))).toBe(true);
  });

  it('DeepSearchModal enumerates packages via OData IntegrationPackages before artifacts', async () => {
    const jsonHdr = { 'Content-Type': 'application/json' };
    const urls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        urls.push(url);
        if (url.includes('/IntegrationPackages?$format=json')) {
          return new Response(JSON.stringify({ d: { results: [{ Id: 'Order_Pkg', Name: 'Order Package' }] } }), {
            status: 200,
            headers: jsonHdr,
          });
        }
        if (url.includes("IntegrationPackages('Order_Pkg')/IntegrationDesigntimeArtifacts")) {
          return new Response(JSON.stringify({ d: { results: [] } }), { status: 200, headers: jsonHdr });
        }
        return new Response(JSON.stringify([]), { status: 200, headers: jsonHdr });
      })
    );

    DeepSearchModal.open({ packageId: 'Order_Pkg' });
    const host = document.getElementById('ih-deep-search-modal-host')!;
    const crawlBtn = Array.from(host.shadowRoot!.querySelectorAll('button')).find(
      (b) => b.textContent === 'Index Package iFlows'
    )!;
    crawlBtn.click();
    await new Promise((r) => setTimeout(r, 40));

    expect(urls.some((u) => u.includes('/odata/api/v1/IntegrationPackages?$format=json'))).toBe(true);
    expect(urls.some((u) => u.includes("IntegrationPackages('Order_Pkg')/IntegrationDesigntimeArtifacts"))).toBe(true);
    expect(urls.some((u) => u.includes('/odata/api/v1/IntegrationDesigntimeArtifacts?$format=json'))).toBe(false);
  });

  it('drawer.setTheme updates open overlay modals live and showPluginPopup supports Escape teardown', () => {
    const drawer = new IntegrationDrawer();
    drawer.mount();

    const modal = ConverterModal.open({ theme: 'light' });
    const convHost = document.getElementById('ih-converter-modal-host')!;
    expect(convHost.getAttribute('data-theme')).toBe('light');

    drawer.setTheme('dark');
    expect(convHost.getAttribute('data-theme')).toBe('dark');

    drawer.showPluginPopup('Plugin Body', 'Sample Plugin');
    const drawerShadow = document.getElementById('ih-drawer-host')!.shadowRoot!;
    const dialog = drawerShadow.querySelector('[role="dialog"]');
    expect(dialog?.getAttribute('aria-modal')).toBe('true');

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(drawerShadow.querySelector('.ih-plugin-backdrop')).toBeNull();

    modal.close();
    drawer.destroy();
  });

  it('renders SettingsTab, InfoTab, RecentTab, and RuntimeTab cleanly', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ d: { results: [] } }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
    );

    const ctx = createMockTabContext();
    const settingsContainer = document.createElement('div');
    const settingsTab = new SettingsTab(ctx);
    settingsTab.mount(settingsContainer);
    await new Promise((r) => setTimeout(r, 20));
    expect(settingsContainer.textContent).toContain('Behavior & Theme');
    expect(settingsContainer.textContent).toContain('About Integration Sweet');

    const infoContainer = document.createElement('div');
    const infoTab = new InfoTab(ctx);
    infoTab.mount(infoContainer);
    await new Promise((r) => setTimeout(r, 20));
    expect(infoContainer.textContent).toContain('Order_Sync_Flow');

    const recentContainer = document.createElement('div');
    const recentTab = new RecentTab(ctx);
    recentTab.mount(recentContainer);
    await new Promise((r) => setTimeout(r, 20));
    expect(recentContainer.textContent).toContain('Favorites');

    const runtimeContainer = document.createElement('div');
    const runtimeTab = new RuntimeTab(ctx);
    runtimeTab.mount(runtimeContainer);
    await new Promise((r) => setTimeout(r, 20));
    expect(runtimeContainer.textContent).toContain('Runtime Environments');

    settingsTab.destroy();
    infoTab.destroy();
    recentTab.destroy();
    runtimeTab.destroy();
  });

  it('drawer exposes TRACE ON/OFF toggle on both collapsed rail and expanded flow bar', async () => {
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL) =>
        new Response('', { status: 200, headers: { 'x-csrf-token': 'tok-1' } })
    );
    vi.stubGlobal('fetch', fetchMock);

    const drawer = new IntegrationDrawer();
    drawer.mount();
    await drawer.updateTenantContext({
      host: 'dev-tenant.integrationsuite.cfapps.eu10.hana.ondemand.com',
      tenantId: 'dev-tenant',
      cpiPlatform: 'cf',
      environmentTier: 'DEV',
      environmentColor: '#30d158',
      urlExtension: '',
      runtimePathExtension: '',
      activeArtifactId: 'Order_Sync_Flow',
      activeArtifactType: 'IFlow',
      activeRawArtifactType: 'IFlow',
      activePackageId: 'Order_Pkg',
      runtimeLocationId: 'cloudintegration',
      runtimeLocations: [],
    });

    const shadow = document.getElementById('ih-drawer-host')!.shadowRoot!;
    const railTrace = shadow.getElementById('ih-rail-trace-btn') as HTMLButtonElement;
    const flowTrace = shadow.getElementById('ih-flow-trace-btn') as HTMLButtonElement;
    expect(railTrace).not.toBeNull();
    expect(flowTrace).not.toBeNull();
    expect(flowTrace.textContent).toContain('Trace: OFF');

    railTrace.click();
    await vi.waitFor(() => {
      expect(
        fetchMock.mock.calls.some((c) => String(c[0]).includes('IntegrationComponentSetMplLogLevelCommand'))
      ).toBe(true);
    });
    await vi.waitFor(() => {
      expect(flowTrace.textContent).toContain('Trace: ON');
      expect(railTrace.classList.contains('ih-rail-btn-active')).toBe(true);
    });

    flowTrace.click();
    await vi.waitFor(() => {
      expect(flowTrace.textContent).toContain('Trace: OFF');
      expect(railTrace.classList.contains('ih-rail-btn-active')).toBe(false);
    });

    drawer.destroy();
  });
});
