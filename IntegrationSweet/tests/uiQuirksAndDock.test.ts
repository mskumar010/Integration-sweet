// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QUIRK_AUTO_PROPERTIES_KEY, runAutoUiQuirks } from '../src/content/cpi/uiQuirks';
import { initPageBridge } from '../src/content/pageBridge';
import { IntegrationDrawer } from '../src/content/ui/drawer';

describe('Docked Layout Reserve & iSuite UI Fixes Tab', () => {
  let drawer: IntegrationDrawer;
  const syncStore: Record<string, unknown> = { openMessageSidebarOnStartup: false };
  const localStore: Record<string, unknown> = {};

  beforeEach(() => {
    vi.stubGlobal('chrome', {
      runtime: { id: 'test-ext', getManifest: () => ({ version: '1.0.4' }), lastError: null },
      storage: {
        sync: {
          get: vi.fn((_k, cb) => cb?.(syncStore)),
          set: vi.fn((items, cb) => {
            Object.assign(syncStore, items);
            cb?.();
          }),
        },
        local: {
          get: vi.fn((_k, cb) => cb?.(localStore)),
          set: vi.fn((items, cb) => {
            Object.assign(localStore, items);
            cb?.();
          }),
          remove: vi.fn((_k, cb) => cb?.()),
        },
        onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ d: { results: [] } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      )
    );
    drawer = new IntegrationDrawer();
  });

  afterEach(() => {
    drawer.destroy();
    document.body.innerHTML = '';
    document.documentElement.removeAttribute('data-ih-dock-width');
    document.documentElement.style.removeProperty('--ih-dock-width');
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('reserves right-side viewport width in dock mode and switches cleanly to overlay/float', async () => {
    drawer.mount();
    expect(drawer.getLayoutMode()).toBe('dock');
    expect(document.documentElement.getAttribute('data-ih-dock-width')).toBe('44');
    expect(document.documentElement.style.getPropertyValue('--ih-dock-width')).toBe('44px');

    drawer.setExpanded(true);
    expect(document.documentElement.getAttribute('data-ih-dock-width')).toBe('380');
    expect(document.documentElement.style.getPropertyValue('--ih-dock-width')).toBe('380px');

    const shadow = drawer.getShadowRoot()!;
    const dockBtn = shadow.getElementById('ih-dock-mode-btn') as HTMLButtonElement;
    expect(dockBtn.textContent).toBe('Dock');

    dockBtn.click();
    await new Promise((r) => setTimeout(r, 15));
    expect(drawer.getLayoutMode()).toBe('overlay');
    expect(dockBtn.textContent).toBe('Float');
    expect(document.documentElement.hasAttribute('data-ih-dock-width')).toBe(false);

    await drawer.setLayoutMode('dock');
    expect(document.documentElement.getAttribute('data-ih-dock-width')).toBe('380');

    drawer.destroy();
    expect(document.documentElement.hasAttribute('data-ih-dock-width')).toBe(false);
  });

  it('mounts iSuite UI Fixes tab and dispatches ih:expand-properties-pane on Fix Now', async () => {
    drawer.mount();
    drawer.setExpanded(true);
    drawer.switchTab('fixes');
    await new Promise((r) => setTimeout(r, 20));

    const shadow = drawer.getShadowRoot()!;
    const content = shadow.getElementById('ih-drawer-content')!;
    expect(content.textContent).toContain('Expand iFlow Properties Pane');

    const dispatched: Array<{ heightPercent?: number }> = [];
    document.addEventListener(
      'ih:expand-properties-pane',
      (e) => {
        dispatched.push((e as CustomEvent<{ heightPercent?: number }>).detail);
      },
      { once: true }
    );

    const fixBtn = Array.from(content.querySelectorAll('button')).find(
      (b) => b.textContent === 'Fix Now'
    ) as HTMLButtonElement;
    fixBtn.click();
    await new Promise((r) => setTimeout(r, 20));

    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]?.heightPercent).toBe(38);
  });

  it('expands minimized iFlow Properties Splitter via SAP UI5 API in pageBridge', async () => {
    const firePress = vi.fn();
    const area0SetLayout = vi.fn();
    const area1SetLayout = vi.fn();

    const restoreBtn = document.createElement('button');
    restoreBtn.id = '__xmlview0--iflowSplitter-bar0-restore-btn';
    const splitterEl = document.createElement('div');
    splitterEl.id = '__xmlview0-iflowSplitter';
    document.body.append(restoreBtn, splitterEl);

    (window as unknown as { sap: unknown }).sap = {
      ui: {
        getCore: () => ({
          byId: (id: string) => {
            if (id === restoreBtn.id) return { firePress };
            if (id === splitterEl.id) {
              return {
                getContentAreas: () => [
                  { setLayoutData: area0SetLayout },
                  { setLayoutData: area1SetLayout },
                ],
              };
            }
            return undefined;
          },
        }),
        layout: {
          SplitterLayoutData: class {
            constructor(public cfg: { size: string }) {}
          },
        },
      },
    };

    initPageBridge();
    window.postMessage(
      { source: 'integration-helper-content', nonce: 'quirk-nonce', action: 'ping' },
      '*'
    );
    await new Promise((r) => setTimeout(r, 20));

    window.postMessage(
      {
        source: 'integration-helper-content',
        nonce: 'quirk-nonce',
        action: 'expand-properties-pane',
        payload: { heightPercent: 50 },
      },
      '*'
    );
    await new Promise((r) => setTimeout(r, 20));

    expect(firePress).toHaveBeenCalledTimes(1);
    expect(area0SetLayout).toHaveBeenCalledWith(expect.objectContaining({ cfg: { size: '50%' } }));
    expect(area1SetLayout).toHaveBeenCalledWith(expect.objectContaining({ cfg: { size: '50%' } }));

    // Verify runAutoUiQuirks fires only when auto preference is enabled and inside an iFlow
    localStore[QUIRK_AUTO_PROPERTIES_KEY] = true;
    const autoEvents: number[] = [];
    document.addEventListener('ih:expand-properties-pane', () => autoEvents.push(1), { once: true });
    await runAutoUiQuirks({
      host: 'dev.hana.ondemand.com',
      tenantId: 'dev',
      cpiPlatform: 'cf',
      environmentTier: 'DEV',
      environmentColor: '#30d158',
      urlExtension: '',
      runtimePathExtension: '',
      activeArtifactId: 'Order_Flow',
      activeArtifactType: 'IFlow',
      activeRawArtifactType: 'IFlow',
      activePackageId: 'Order_Pkg',
      runtimeLocationId: 'cloudintegration',
      runtimeLocations: [],
    });
    expect(autoEvents).toHaveLength(1);
  });
});
