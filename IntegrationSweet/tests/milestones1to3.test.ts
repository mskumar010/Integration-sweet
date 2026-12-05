// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import * as zlib from 'node:zlib';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { extractZipEntries } from '../src/common/archiveDecompressor';
import {
  DataStoreClient,
  decodeCompressedDataStorePayload,
} from '../src/services/dataStoreClient';
import { CpiApiClient } from '../src/content/cpi/api';
import { buildCacheKey, getAllCachedBundlesForHost } from '../src/services/iflowIndexCache';
// @ts-expect-error - package.mjs is an ESM Node script
import { buildFirefoxManifest } from '../scripts/package.mjs';
import { initPageBridge } from '../src/content/pageBridge';
import { Drawer } from '../src/content/ui/drawer';

function buildTestZip(files: Array<{ name: string; content: string; compress?: boolean }>): Uint8Array {
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;

  for (const f of files) {
    const nameBuf = Buffer.from(f.name, 'utf8');
    const rawBuf = Buffer.from(f.content, 'utf8');
    const method = f.compress ? 8 : 0;
    const compBuf = f.compress ? zlib.deflateRawSync(rawBuf) : rawBuf;

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(0, 6);
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt32LE(0, 14);
    lfh.writeUInt32LE(compBuf.length, 18);
    lfh.writeUInt32LE(rawBuf.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);
    localParts.push(lfh, nameBuf, compBuf);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt32LE(compBuf.length, 20);
    cdh.writeUInt32LE(rawBuf.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt32LE(offset, 42);
    cdParts.push(cdh, nameBuf);

    offset += 30 + nameBuf.length + compBuf.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return new Uint8Array(Buffer.concat([...localParts, cdBuf, eocd]));
}

describe('Milestone 1: Zero-Dep GZIP/ZIP Decompression & Offline Index Cache', () => {
  it('decompresses GZIP binary and Base64-wrapped GZIP DataStore payloads cleanly', async () => {
    const xml = '<Order><Id>GZIP-101</Id></Order>';
    const gz = zlib.gzipSync(Buffer.from(xml, 'utf8'));

    const resBin = await decodeCompressedDataStorePayload(new Uint8Array(gz));
    expect(resBin.payloadType).toBe('xml');
    expect(resBin.decoded).toBe(xml);
    expect(resBin.formatted).toContain('<Id>GZIP-101</Id>');

    const b64Gz = Buffer.from(gz).toString('base64');
    const resB64 = await decodeCompressedDataStorePayload(b64Gz);
    expect(resB64.isBase64).toBe(true);
    expect(resB64.decoded).toBe(xml);
  });

  it('extracts Stored and Deflated ZIP entries and wires multi-file DataStoreClient payloads', async () => {
    const zipBytes = buildTestZip([
      { name: 'headers.xml', content: '<Headers><X>1</X></Headers>', compress: false },
      { name: 'body.json', content: '{"orderId":77,"status":"OK"}', compress: true },
    ]);

    const entries = await extractZipEntries(zipBytes);
    expect(entries.map((e) => e.name)).toEqual(['headers.xml', 'body.json']);
    expect(entries[1]?.text).toBe('{"orderId":77,"status":"OK"}');

    const spy = vi.spyOn(CpiApiClient, 'fetch').mockResolvedValueOnce(zipBytes.buffer);
    const client = new DataStoreClient();
    const res = await client.getDataStorePayload('MyStore', 'ZIP-Entry');
    expect(res.archiveFiles).toHaveLength(2);
    expect(res.decoded).toContain('"orderId":77');
    expect(res.formatted).toContain('"status": "OK"');
    spy.mockRestore();
  });

  it('builds host-scoped IndexedDB keys and degrades gracefully when indexedDB is absent', async () => {
    expect(buildCacheKey('acme.hana.ondemand.com', 'OrderFlow')).toBe('acme.hana.ondemand.com::OrderFlow');
    const map = await getAllCachedBundlesForHost('acme.hana.ondemand.com');
    expect(map).toBeInstanceOf(Map);
  });
});

describe('Milestone 2: Single-Source Firefox & Edge MV3 Target', () => {
  it('generates valid Firefox MV3 manifest from Chromium base manifest with gecko id and background.scripts', () => {
    const rootDir = path.resolve(__dirname, '..');
    const baseManifest = JSON.parse(
      fs.readFileSync(path.join(rootDir, 'public/manifest.json'), 'utf8')
    );

    const ff = buildFirefoxManifest(baseManifest);
    expect(ff.manifest_version).toBe(3);
    expect(ff.name).toBe('Integration Sweet');
    expect(ff.background.service_worker).toBeUndefined();
    expect(ff.background.scripts).toEqual(['background/index.js']);
    expect(ff.background.type).toBe('module');
    expect(ff.browser_specific_settings?.gecko?.id).toContain('@');
    expect(ff.browser_specific_settings?.gecko?.strict_min_version).toBe('128.0');

    const distFirefoxManifest = path.join(rootDir, 'dist-firefox/manifest.json');
    if (fs.existsSync(distFirefoxManifest)) {
      const builtFf = JSON.parse(fs.readFileSync(distFirefoxManifest, 'utf8'));
      expect(builtFf.background.scripts).toEqual(['background/index.js']);
    }
  });
});

describe('Milestone 3: Integration Sweet Dark Mode & PageBridge Theme Sync', () => {
  it('switches SAP UI5 theme via nonced MAIN-world set-theme bridge and fires drawer ih:theme-changed', async () => {
    let appliedTheme = 'sap_horizon';
    const applyThemeSpy = vi.fn((next: string) => {
      appliedTheme = next;
    });
    (window as unknown as Record<string, unknown>).sap = {
      ui: {
        getCore: () => ({
          getConfiguration: () => ({ getTheme: () => appliedTheme }),
          applyTheme: applyThemeSpy,
        }),
      },
    };
    (window as unknown as { __IH_PAGE_BRIDGE_INITIALIZED__?: boolean }).__IH_PAGE_BRIDGE_INITIALIZED__ = false;
    initPageBridge();

    window.dispatchEvent(
      new MessageEvent('message', {
        source: window,
        origin: window.location.origin,
        data: { source: 'integration-helper-content', nonce: 'test-nonce-1', action: 'ping' },
      })
    );
    window.dispatchEvent(
      new MessageEvent('message', {
        source: window,
        origin: window.location.origin,
        data: {
          source: 'integration-helper-content',
          nonce: 'test-nonce-1',
          action: 'set-theme',
          payload: { isDark: true },
        },
      })
    );
    expect(applyThemeSpy).toHaveBeenCalledWith('sap_horizon_dark');

    window.dispatchEvent(
      new MessageEvent('message', {
        source: window,
        origin: window.location.origin,
        data: {
          source: 'integration-helper-content',
          nonce: 'test-nonce-1',
          action: 'set-theme',
          payload: { isDark: false },
        },
      })
    );
    expect(applyThemeSpy).toHaveBeenCalledWith('sap_horizon');

    const themeEvents: Array<'light' | 'dark'> = [];
    const listener = (e: Event) => {
      themeEvents.push((e as CustomEvent<{ theme: 'light' | 'dark' }>).detail.theme);
    };
    document.addEventListener('ih:theme-changed', listener);
    const drawer = new Drawer();
    drawer.mount();
    drawer.setTheme('dark');
    expect(themeEvents).toContain('dark');
    drawer.destroy();
    document.removeEventListener('ih:theme-changed', listener);
    delete (window as unknown as Record<string, unknown>).sap;
  });

  it('ships Dark-CPI-aligned BPMN and UI5 host dark styling guarded away from inline trace highlights', () => {
    const css = fs.readFileSync(path.resolve(__dirname, '../src/content/style.css'), 'utf8');
    expect(css).toContain('html[data-ih-page-dark="true"]');
    expect(css).toContain('--DarkCpiBaseColor: #1d2d3e');
    expect(css).toContain('.participant');
    expect(css).toContain('.activity:not(.ih-trace-active-step)');
    expect(css).toContain('.sequenceFlow:not(.ih-trace-flow-active):not(.ih-trace-flow-error)');
    expect(css).toContain('.cpides-webuiEECanvasWrapper');
  });

  it('supports sap_fiori_3 theme switch and Dark-CPI autoClose SAP left-nav collapse via pageBridge', () => {
    const applyThemeSpy = vi.fn();
    const fireNavBtn = vi.fn();
    const fireSideToggle = vi.fn();
    let navExpanded = true;

    (window as unknown as Record<string, unknown>).sap = {
      ui: {
        getCore: () => ({
          getConfiguration: () => ({ getTheme: () => 'sap_horizon' }),
          applyTheme: applyThemeSpy,
          byId: (id: string) => {
            if (id === 'shell--navigationList') return { getProperty: () => navExpanded };
            if (id === '__button0') return { firePress: fireNavBtn };
            if (id === 'container-app---app--sideNavigationToggleButton') {
              return { getProperty: () => !navExpanded, firePress: fireSideToggle };
            }
            return undefined;
          },
        }),
      },
    };
    (window as unknown as { __IH_PAGE_BRIDGE_INITIALIZED__?: boolean }).__IH_PAGE_BRIDGE_INITIALIZED__ = false;
    initPageBridge();

    window.dispatchEvent(
      new MessageEvent('message', {
        source: window,
        origin: window.location.origin,
        data: { source: 'integration-helper-content', nonce: 'dc-nonce', action: 'ping' },
      })
    );
    window.dispatchEvent(
      new MessageEvent('message', {
        source: window,
        origin: window.location.origin,
        data: {
          source: 'integration-helper-content',
          nonce: 'dc-nonce',
          action: 'set-theme',
          payload: { isDark: false, sapThemeName: 'sap_fiori_3' },
        },
      })
    );
    expect(applyThemeSpy).toHaveBeenCalledWith('sap_fiori_3');

    window.dispatchEvent(
      new MessageEvent('message', {
        source: window,
        origin: window.location.origin,
        data: { source: 'integration-helper-content', nonce: 'dc-nonce', action: 'collapse-sap-nav' },
      })
    );
    expect(fireNavBtn).toHaveBeenCalledTimes(1);

    navExpanded = false;
    window.dispatchEvent(
      new MessageEvent('message', {
        source: window,
        origin: window.location.origin,
        data: { source: 'integration-helper-content', nonce: 'dc-nonce', action: 'collapse-sap-nav' },
      })
    );
    expect(fireSideToggle).toHaveBeenCalledTimes(1);

    delete (window as unknown as Record<string, unknown>).sap;
  });
});
