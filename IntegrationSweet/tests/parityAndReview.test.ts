// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearLogBuffer,
  formatBufferedLogs,
  getLogLevel,
  logger,
  normalizeLogLevel,
  setLogLevel,
} from '../src/common/logger';
import {
  getShellArea,
  isEditorInEditMode,
  performSpaNavigation,
} from '../src/common/navigation';
import {
  applyTabFavicon,
  applyThemeColorMeta,
  buildColoredFaviconDataUrl,
  deriveAppNameFromPath,
  resolveHostDocumentTitle,
} from '../src/content/cpi/branding';
import { parseSecurityMaterialsResponse } from '../src/content/cpi/credentials';
import * as credentialsApi from '../src/content/cpi/credentials';
import * as messagesApi from '../src/content/cpi/messages';
import * as tenantApi from '../src/content/cpi/tenant';
import { detectCpiArtifact } from '../src/common/urlMatcher';
import { addVisit, buildHistoryView } from '../src/common/visitHistory';
import { CredentialsModal } from '../src/content/ui/credentialsModal';
import { Drawer } from '../src/content/ui/drawer';
import { MessagesTab } from '../src/content/ui/tabs/messagesTab';
import { initPopup } from '../src/popup/popup';
import { getApplicableResourceHooks } from '../src/plugins/registry';

function makeTenantCtx(overrides: Partial<tenantApi.TenantContext> = {}): tenantApi.TenantContext {
  return {
    host: 'acme.integrationsuite.cfapps.eu10.hana.ondemand.com',
    tenantId: 'acme',
    cpiPlatform: 'cf',
    environmentTier: 'DEV',
    environmentColor: '#34c759',
    urlExtension: '',
    runtimePathExtension: '',
    activeArtifactId: 'OrderFlow_V1',
    activeArtifactType: 'IFlow',
    activeRawArtifactType: 'IFlow',
    activePackageId: 'OrderPkg',
    runtimeLocationId: 'cloudintegration',
    runtimeLocations: [],
    ...overrides,
  };
}

describe('Navigation Edit-Mode Guard & Same-Area SPA Routing', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    window.history.replaceState({}, '', '/shell/design/contentpackage/Pkg/integrationflows/Flow1');
  });

  it('extracts SAP shell area for CF and Neo paths', () => {
    expect(getShellArea('/shell/design/contentpackage/Pkg')).toBe('design');
    expect(getShellArea('/itspaces/shell/monitoring/Messages/')).toBe('monitoring');
    expect(getShellArea('/shell/home')).toBe('home');
    expect(getShellArea('/other')).toBe('');
  });

  it('detects Edit Mode when Save/Speichern is visible without Edit/Bearbeiten', () => {
    const saveBtn = document.createElement('button');
    saveBtn.title = 'Save';
    document.body.appendChild(saveBtn);

    expect(isEditorInEditMode({ activeArtifactId: 'Flow1', activeArtifactType: 'IFlow' })).toBe(true);
    expect(isEditorInEditMode({ activeArtifactId: 'Pkg', activeArtifactType: 'Package' })).toBe(false);

    const editBtn = document.createElement('button');
    editBtn.textContent = 'Edit';
    document.body.appendChild(editBtn);
    expect(isEditorInEditMode({ activeArtifactId: 'Flow1', activeArtifactType: 'IFlow' })).toBe(false);

    editBtn.style.display = 'none';
    saveBtn.title = 'Speichern';
    expect(isEditorInEditMode({ activeArtifactId: 'Flow1', activeArtifactType: 'IFlow' })).toBe(true);
  });

  it('uses pushState + popstate inside same shell area and blocks in Edit Mode', () => {
    const popSpy = vi.fn();
    window.addEventListener('popstate', popSpy);
    const pushSpy = vi.spyOn(window.history, 'pushState');

    const resSame = performSpaNavigation('/shell/design/contentpackage/OtherPkg?section=ARTIFACTS', {
      activeArtifactId: 'Flow1',
      activeArtifactType: 'IFlow',
    });
    expect(resSame).toBe('pushstate');
    expect(pushSpy).toHaveBeenCalledTimes(1);
    expect(popSpy).toHaveBeenCalledTimes(1);

    const blockedSpy = vi.fn();
    const saveBtn = document.createElement('button');
    saveBtn.title = 'Save';
    document.body.appendChild(saveBtn);

    const resBlocked = performSpaNavigation('/shell/monitoring/Messages/', {
      activeArtifactId: 'Flow1',
      activeArtifactType: 'IFlow',
      onEditBlocked: blockedSpy,
    });
    expect(resBlocked).toBe('blocked-edit');
    expect(blockedSpy).toHaveBeenCalledTimes(1);

    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);
    const ev = new MouseEvent('click', { ctrlKey: true, cancelable: true });
    expect(performSpaNavigation('/shell/monitoring/Messages/', { event: ev })).toBe('new-tab');
    expect(openSpy).toHaveBeenCalledTimes(1);

    openSpy.mockRestore();
    pushSpy.mockRestore();
    window.removeEventListener('popstate', popSpy);
  });
});

describe('Resource Editor Plugin Hook Scoping', () => {
  it('maps only matching editor hooks for Script, Script_Collection, XSLT, Message_Mapping', () => {
    expect(getApplicableResourceHooks({ activeRawArtifactType: 'Script' }, 'https://x/')).toEqual(['scriptButton']);
    expect(getApplicableResourceHooks({ activeRawArtifactType: 'Script_Collection' }, 'https://x/')).toEqual([
      'scriptCollectionButton',
    ]);
    expect(getApplicableResourceHooks({ activeRawArtifactType: 'XSLT' }, 'https://x/')).toEqual(['xsltButton']);
    expect(getApplicableResourceHooks({ activeRawArtifactType: 'M_Mapping' }, 'https://x/')).toEqual([
      'messageMappingButton',
    ]);
    expect(getApplicableResourceHooks({ activeRawArtifactType: 'Message_Mapping' }, 'https://x/')).toEqual([
      'messageMappingButton',
    ]);
    expect(getApplicableResourceHooks({ activeRawArtifactType: 'IFlow' }, 'https://x/shell/design')).toEqual([]);
    expect(getApplicableResourceHooks({ activeRawArtifactType: 'Package' }, 'https://x/shell/design')).toEqual([]);
    expect(
      getApplicableResourceHooks(
        { activeRawArtifactType: null },
        'https://t.hana.ondemand.com/shell/design/contentpackage/P/integrationflows/F/resources/script/a.groovy'
      )
    ).toEqual(['scriptButton']);
  });
});

describe('MessagesTab Rolling LogStart & Count', () => {
  it('passes getDefaultLogStartIso() to fetchRecentMessages and honors cust.count', async () => {
    const custSpy = vi.spyOn(tenantApi, 'getHostCustomization').mockResolvedValue({
      ...tenantApi.DEFAULT_HOST_CUSTOMIZATION,
      count: 15,
      maxcount: 35,
    });
    const rtSpy = vi.spyOn(tenantApi, 'fetchRuntimeArtifactInfo').mockResolvedValue(null);
    const msgsSpy = vi.spyOn(messagesApi, 'fetchRecentMessages').mockResolvedValue([
      {
        messageGuid: 'GUID-1234',
        status: 'COMPLETED',
        logStart: '12:00:00',
        logEnd: '12:00:01',
        dateStr: '2026-12-05',
        timeStr: '12:00:01',
        rawTimestamp: Date.now(),
        logLevel: 'INFO',
        flowName: 'OrderFlow_V1',
      },
    ]);

    const host = document.createElement('div');
    const tab = new MessagesTab({
      getTenantContext: () => makeTenantCtx(),
      getTheme: () => 'light',
      setTheme: () => undefined,
      navigateInApp: () => undefined,
      showToast: () => undefined,
      showPopup: () => undefined,
      onRuntimeChanged: () => undefined,
      onThemeChanged: () => undefined,
      onPluginsChanged: () => undefined,
    });

    tab.mount(host);
    await new Promise((r) => setTimeout(r, 20));

    expect(msgsSpy).toHaveBeenCalledTimes(1);
    const args = msgsSpy.mock.calls[0]!;
    expect(args[0]).toBe('OrderFlow_V1');
    expect(args[2]).toBe(15);
    expect(typeof args[4]).toBe('string');
    expect(args[4]).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);
    expect(host.querySelector('button[title*="Copy Message GUID (GUID-1234)"]')).not.toBeNull();

    tab.destroy();
    custSpy.mockRestore();
    rtSpy.mockRestore();
    msgsSpy.mockRestore();
  });
});

describe('Host Branding, SVG Favicon & Diagnostic Logger', () => {
  it('resolves $iflow.name / $name tokens and generates colored SVG favicons', () => {
    expect(deriveAppNameFromPath('/shell/monitoring/MessageStatusOverview')).toBe(
      'Monitoring / Message Status Overview'
    );
    expect(
      resolveHostDocumentTitle('PRD - $iflow.name', {
        activeArtifactId: 'InvoiceFlow',
        pathname: '/shell/design/contentpackage/Pkg/integrationflows/InvoiceFlow',
      })
    ).toBe('PRD - InvoiceFlow');
    expect(
      resolveHostDocumentTitle('PRD - $iflow.name', {
        activeArtifactId: null,
        pathname: '/shell/monitoring/DataStores',
      })
    ).toBe('PRD - Monitoring / Data Stores');

    const greenIcon = buildColoredFaviconDataUrl('green');
    expect(greenIcon).toMatch(/^data:image\/svg\+xml,/);
    expect(buildColoredFaviconDataUrl('default')).toBeNull();

    applyTabFavicon('red', document);
    const link = document.querySelector<HTMLLinkElement>('link[data-ih-favicon="true"]');
    expect(link?.href).toContain('data:image/svg+xml');

    applyThemeColorMeta('#ff453a', document);
    expect(document.querySelector<HTMLMetaElement>("meta[name='theme-color']")?.content).toBe('#ff453a');

    applyTabFavicon('default', document);
    expect(document.querySelector('link[data-ih-favicon="true"]')).toBeNull();
  });

  it('switches log level at runtime and formats buffered diagnostic logs', () => {
    const prev = getLogLevel();
    clearLogBuffer();
    setLogLevel('log');
    expect(getLogLevel()).toBe('info');
    expect(normalizeLogLevel('DEBUG')).toBe('debug');

    logger.debug('hidden-at-info');
    logger.info('visible-info', { count: 2 });
    const dump = formatBufferedLogs();
    expect(dump).not.toContain('hidden-at-info');
    expect(dump).toContain('[INFO] visible-info {"count":2}');

    clearLogBuffer();
    setLogLevel(prev);
  });
});

describe('Security Materials Credentials Parser', () => {
  it('filters strictly for DEPLOYED credentials without mutating entries and maps categories', () => {
    const raw = {
      artifactInformations: [
        {
          name: 'Z_UNDEPLOYED_CRED',
          type: 'USER_CREDENTIALS',
          deployState: 'UNDEPLOYED',
          tags: [{ name: 'sec:credential.kind', value: 'default' }],
        },
        {
          name: 'SF_API_OAUTH',
          type: 'OAUTH2_CREDENTIALS',
          deployState: 'DEPLOYED',
          tags: [
            { name: 'sec:credential.kind', value: 'oauth2:default' },
            { name: 'sec:grant.type', value: 'client_credentials' },
          ],
        },
        {
          name: 'BTP_SAML',
          type: 'OAUTH2_SAML_BEARER_ASSERTION',
          deployState: 'DEPLOYED',
          tags: [
            { name: 'sec:credential.kind', value: 'OAuth2SAMLBearerAssertion' },
            { name: 'targetSystemType', value: 'CloudFoundry' },
          ],
        },
        {
          name: 'AZURE_M365',
          type: 'TOKEN_CREDENTIAL',
          deployState: 'DEPLOYED',
          tags: [{ name: 'provider', value: 'Microsoft_365' }],
        },
      ],
    };

    const parsed = parseSecurityMaterialsResponse(raw);
    expect(raw.artifactInformations[0]!.deployState).toBe('UNDEPLOYED');
    expect(parsed.map((p) => p.name)).toEqual(['AZURE_M365', 'BTP_SAML', 'SF_API_OAUTH']);
    expect(parsed.find((p) => p.name === 'SF_API_OAUTH')?.categoryLabel).toBe('OAuth2 Client Credentials');
    expect(parsed.find((p) => p.name === 'BTP_SAML')?.categoryLabel).toBe(
      'OAuth2 SAML Bearer Assertion (BTP CF)'
    );
    expect(parsed.find((p) => p.name === 'AZURE_M365')?.categoryLabel).toBe(
      'OAuth2 Authorization Code (Microsoft 365)'
    );
  });

  it('mounts Shadow DOM CredentialsModal, filters entries, and cleans up on close', async () => {
    const spy = vi.spyOn(credentialsApi, 'fetchSecurityMaterials').mockResolvedValue([
      {
        name: 'SF_OAUTH',
        type: 'OAUTH2_CREDENTIALS',
        categoryKey: 'client_credentials',
        categoryLabel: 'OAuth2 Client Credentials',
        deployState: 'DEPLOYED',
      },
      {
        name: 'SFTP_BASIC',
        type: 'USER_CREDENTIALS',
        categoryKey: 'default',
        categoryLabel: 'User Credentials',
        deployState: 'DEPLOYED',
      },
    ]);

    const modal = CredentialsModal.open({ urlExtension: '' });
    await new Promise((r) => setTimeout(r, 20));

    const host = document.getElementById('ih-credentials-modal-host');
    expect(host?.shadowRoot?.textContent).toContain('SF_OAUTH');
    expect(host?.shadowRoot?.textContent).toContain('SFTP_BASIC');

    const input = host?.shadowRoot?.querySelector<HTMLInputElement>('input[type="search"]');
    expect(input).not.toBeNull();
    input!.value = 'sftp';
    input!.dispatchEvent(new Event('input'));

    expect(host?.shadowRoot?.textContent).not.toContain('SF_OAUTH');
    expect(host?.shadowRoot?.textContent).toContain('SFTP_BASIC');

    modal.close();
    expect(document.getElementById('ih-credentials-modal-host')).toBeNull();
    spy.mockRestore();
  });
});

describe('Monitoring URL & Recent History Bugfix + Decluttered Popup + Drawer Rail', () => {
  it('never classifies monitoring Artifacts JSON filter URLs as an IFlow and prunes stale {"artifact":""} entries', () => {
    const monUrl = 'https://tenant.integrationsuite.cfapps.eu10.hana.ondemand.com/shell/monitoring/Artifacts/%7B%22artifact%22%3A%22%22%7D';
    expect(detectCpiArtifact(monUrl)).toBeNull();
    expect(tenantApi.parseActiveArtifactFromUrl(monUrl)).toEqual({ id: null, type: 'Other' });

    const cleaned = addVisit(
      [
        { name: '{"artifact":""}', type: 'IFlow', url: monUrl },
        { name: 'ValidFlow_V1', type: 'IFlow', url: 'https://tenant/shell/design/contentpackage/P/integrationflows/ValidFlow_V1' },
      ],
      { name: '{"artifact":""}', type: 'IFlow', url: monUrl }
    );
    expect(cleaned.map((e) => e.name)).toEqual(['ValidFlow_V1']);

    const view = buildHistoryView(
      [{ name: '{"artifact":""}', type: 'IFlow', url: monUrl }],
      null
    );
    expect(view.recent).toHaveLength(0);
    expect(view.favorites).toHaveLength(0);
  });

  it('renders minimal clutter-free popup without duplicate tabs or converter button', async () => {
    document.body.innerHTML = `
      <span id="popup-status"></span>
      <span id="tenant-host"></span>
      <span id="tenant-tier"></span>
      <span id="active-flow"></span>
      <button id="btn-toggle-drawer"></button>
      <p id="popup-hint"></p>
      <span id="popup-version"></span>
    `;
    await initPopup();
    expect(document.getElementById('btn-toggle-drawer')).not.toBeNull();
    expect(document.querySelector('.popup-tabs')).toBeNull();
    expect(document.getElementById('btn-open-converter')).toBeNull();
  });

  it('organizes collapsed Drawer rail with core tabs and 1-click XML <-> JSON converter button', () => {
    const drawer = new Drawer();
    drawer.mount();
    const shadow = document.getElementById('ih-drawer-host')?.shadowRoot;
    expect(shadow).toBeTruthy();
    expect(shadow!.getElementById('ih-tab-btn-messages')).not.toBeNull();
    expect(shadow!.getElementById('ih-tab-btn-recent')).not.toBeNull();
    expect(shadow!.getElementById('ih-tab-btn-keystore')).not.toBeNull();
    expect(shadow!.getElementById('ih-rail-converter-btn')).not.toBeNull();
    expect(shadow!.getElementById('ih-tab-btn-settings')).not.toBeNull();
    drawer.destroy();
  });
});
