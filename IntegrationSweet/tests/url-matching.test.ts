import { describe, it, expect } from 'vitest';
import {
  isCpiInjectedUrl,
  detectCpiArtifact,
  matchesPattern,
  globToRegExp,
} from '../src/common/urlMatcher';

describe('URL Matching & Artifact Router', () => {
  // 13 Positive CPI test URLs from CPI-Helper test suite
  const cpiUrls = [
    'https://acme.integrationsuite.cfapps.eu10.hana.ondemand.com/shell/design',
    'https://acme.integrationsuite.cfapps.eu10.hana.ondemand.com/shell/design/contentpackage/Pkg/integrationflows/Flow',
    'https://acme.integrationsuite-cpi049.cfapps.eu10-003.hana.ondemand.com/shell/home',
    'https://acme.integrationsuite-trial.cfapps.us10-001.hana.ondemand.com/shell/monitoring/Messages',
    'https://acme.integrationsuite.cfapps.eu10.hana.ondemand.com/',
    'https://acme.integrationsuite.cfapps.eu10.hana.ondemand.com/shell',
    'https://acme.integrationsuite.cfapps.eu10.hana.ondemand.com/shell?sap-language=en',
    'https://acme.integrationsuite.cfapps.eu10.hana.ondemand.com/login/callback?code=abc',
    'https://acme.it-cpi018.cfapps.eu10-003.hana.ondemand.com/itspaces/shell/design',
    'https://acme.it-cpi018.cfapps.eu10-003.hana.ondemand.com/itspaces',
    'https://p0349-tmn.hci.eu1.hana.ondemand.com/itspaces/',
    'https://e1234-tmn.hci.eu2.hana.ondemand.com/',
    'https://acme.integrationsuite.cfapps.cn40.platform.sapcloud.cn/shell/design',
  ];

  // 13 Negative non-CPI test URLs from CPI-Helper test suite
  const nonCpiUrls = [
    // Cloud Transport Management
    'https://acme.ts.cfapps.eu10.hana.ondemand.com/main/webapp/index.html',
    'https://acme.ts.cfapps.eu10.hana.ondemand.com/',
    // BTP Cockpit
    'https://cockpit.eu10.hana.ondemand.com/cockpit/#/globalaccount/123',
    'https://emea.cockpit.btp.cloud.sap/cockpit',
    // Build Work Zone / launchpad
    'https://acme.launchpad.cfapps.eu10.hana.ondemand.com/site?siteId=abc#Shell-home',
    'https://acme.launchpad.cfapps.eu10.hana.ondemand.com/cp.portal/site#Shell-home',
    'https://flpportal-acme.dispatcher.hana.ondemand.com/sites#Shell-home',
    // Login pages
    'https://acme.authentication.eu10.hana.ondemand.com/login',
    'https://acme.authentication.eu10.hana.ondemand.com/oauth_error',
    'https://accounts.sap.com/saml2/idp/sso',
    // Custom CAP / other apps
    'https://acme-dev-myapp.cfapps.eu10.hana.ondemand.com/index.html',
    'https://acme-dev-myapp.cfapps.eu10.hana.ondemand.com/odata/v4/catalog/Books',
    'https://acme.eu10.hanacloud.ondemand.com/',
  ];

  it('matches all 13 positive CPI URLs', () => {
    for (const url of cpiUrls) {
      const matched = isCpiInjectedUrl(url);
      expect(matched, `Expected positive match for CPI URL: ${url}`).toBe(true);
    }
  });

  it('rejects all 13 non-CPI SAP and external URLs', () => {
    for (const url of nonCpiUrls) {
      const matched = isCpiInjectedUrl(url);
      expect(matched, `Expected negative match for non-CPI URL: ${url}`).toBe(false);
    }
  });

  it('handles invalid or empty URLs gracefully', () => {
    expect(isCpiInjectedUrl('')).toBe(false);
    expect(isCpiInjectedUrl('not-a-valid-url')).toBe(false);
    expect(matchesPattern('https://*.example.com/*', 'invalid')).toBe(false);
  });

  it('globToRegExp properly translates wildcards and question marks', () => {
    const rx = globToRegExp('https://*.example.com/item/?');
    expect(rx.test('https://sub.example.com/item/1')).toBe(true);
    expect(rx.test('https://sub.example.com/item/12')).toBe(false);
    expect(rx.test('https://other.org/item/1')).toBe(false);
  });

  describe('detectCpiArtifact', () => {
    it('detects IFlow artifacts and package IDs', () => {
      const url =
        'https://tenant.integrationsuite.cfapps.eu10.hana.ondemand.com/shell/design/contentpackage/OrderProcessing/integrationflows/OrderRouter_V1';
      const result = detectCpiArtifact(url);
      expect(result).not.toBeNull();
      expect(result?.artifactType).toBe('IFlow');
      expect(result?.artifactId).toBe('OrderRouter_V1');
      expect(result?.packageId).toBe('OrderProcessing');
    });

    it('detects ODATA_API artifacts', () => {
      const url =
        'https://tenant.integrationsuite.cfapps.eu10.hana.ondemand.com/shell/design/contentpackage/SalesPkg/odataservices/SalesService_V2';
      const result = detectCpiArtifact(url);
      expect(result).not.toBeNull();
      expect(result?.artifactType).toBe('ODATA_API');
      expect(result?.artifactId).toBe('SalesService_V2');
    });

    it('detects REST_API artifacts', () => {
      const url =
        'https://tenant.integrationsuite.cfapps.eu10.hana.ondemand.com/shell/design/contentpackage/APIPkg/restapis/CustomerAPI';
      const result = detectCpiArtifact(url);
      expect(result?.artifactType).toBe('REST_API');
      expect(result?.artifactId).toBe('CustomerAPI');
    });

    it('detects Value_Mapping artifacts', () => {
      const url =
        'https://tenant.integrationsuite.cfapps.eu10.hana.ondemand.com/shell/design/contentpackage/Common/valuemappings/CountryCodeMap';
      const result = detectCpiArtifact(url);
      expect(result?.artifactType).toBe('Value_Mapping');
      expect(result?.artifactId).toBe('CountryCodeMap');
    });

    it('detects Script_Collection artifacts', () => {
      const url =
        'https://tenant.integrationsuite.cfapps.eu10.hana.ondemand.com/shell/design/contentpackage/Scripts/scriptcollections/GroovyUtils';
      const result = detectCpiArtifact(url);
      expect(result?.artifactType).toBe('Script_Collection');
      expect(result?.artifactId).toBe('GroovyUtils');
    });

    it('returns null for non-artifact URLs', () => {
      const url = 'https://tenant.integrationsuite.cfapps.eu10.hana.ondemand.com/shell/monitoring/Messages';
      expect(detectCpiArtifact(url)).toBeNull();
    });
  });

  describe('parseActiveArtifactFromUrl (tenant.ts)', () => {
    it('detects IFlow from modern suite /integrationflows/ path and hash', async () => {
      const { parseActiveArtifactFromUrl } = await import('../src/content/cpi/tenant');
      const url = 'https://acme.integrationsuite.cfapps.eu10.hana.ondemand.com/shell/design/contentpackage/Pkg/integrationflows/MyFlow_V1';
      expect(parseActiveArtifactFromUrl(url)).toEqual({ id: 'MyFlow_V1', type: 'IFlow' });
      expect(parseActiveArtifactFromUrl('#/shell/design/package/Pkg/integrationflows/MyFlow_V2?edit=true')).toEqual({ id: 'MyFlow_V2', type: 'IFlow' });
      expect(parseActiveArtifactFromUrl('#/shell/design/contentpackage/OrderToCash/integrationflow/Order_Processing_Flow')).toEqual({ id: 'Order_Processing_Flow', type: 'IFlow' });
    });

    it('detects IFlow from designtime OData artifact URLs', async () => {
      const { parseActiveArtifactFromUrl } = await import('../src/content/cpi/tenant');
      const hash = "#/IntegrationDesigntimeArtifacts(Id='OrderProcessing',Version='active')";
      expect(parseActiveArtifactFromUrl(hash)).toEqual({ id: 'OrderProcessing', type: 'IFlow' });
    });
  });
});
