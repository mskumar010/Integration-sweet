// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  getTenantContext,
  detectEnvironmentTier,
  extractArtifactFromDOM,
} from '../src/content/cpi/tenant';

describe('Tenant & Flow Context Extraction Subsystem (M1 / F2)', () => {
  function setWindowLocation(url: string): void {
    (window as unknown as { location: unknown }).location = new URL(url);
  }

  beforeEach(() => {
    document.body.innerHTML = '';
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  describe('activePackageId and Artifact Extraction', () => {
    it('extracts activePackageId and activeArtifactId from standard Cloud Foundry modern suite URL', () => {
      setWindowLocation(
        'https://my-tenant.integrationsuite.cfapps.eu10.hana.ondemand.com/shell/design/contentpackage/CustomerBilling/integrationflows/InvoiceProcessor_V1'
      );

      const context = getTenantContext();
      expect(context.host).toBe('my-tenant.integrationsuite.cfapps.eu10.hana.ondemand.com');
      expect(context.tenantId).toBe('my-tenant');
      expect(context.activePackageId).toBe('CustomerBilling');
      expect(context.activeArtifactId).toBe('InvoiceProcessor_V1');
      expect(context.activeArtifactType).toBe('IFlow');
      expect(context.urlExtension).toBe('');
    });

    it('extracts activePackageId and activeArtifactId from Neo / itspaces URL', () => {
      setWindowLocation(
        'https://p0349-tmn.hci.eu1.hana.ondemand.com/itspaces/shell/design/contentpackage/FinancialOperations/integrationflows/TaxCalculator'
      );

      const context = getTenantContext();
      expect(context.host).toBe('p0349-tmn.hci.eu1.hana.ondemand.com');
      expect(context.activePackageId).toBe('FinancialOperations');
      expect(context.activeArtifactId).toBe('TaxCalculator');
      expect(context.activeArtifactType).toBe('IFlow');
      expect(context.urlExtension).toBe('itspaces/');
    });

    it('extracts packageId when navigating package details view without artifact', () => {
      setWindowLocation(
        'https://my-tenant.integrationsuite.cfapps.eu10.hana.ondemand.com/shell/design/contentpackage/LogisticsCore?section=ARTIFACTS'
      );

      const context = getTenantContext();
      expect(context.activePackageId).toBe('LogisticsCore');
      expect(context.activeArtifactId).toBe('LogisticsCore');
      expect(context.activeArtifactType).toBe('Package');
    });

    it('extracts activePackageId and activeArtifactId from location hash', () => {
      setWindowLocation(
        'https://my-tenant.integrationsuite.cfapps.eu10.hana.ondemand.com/shell/design#shell/design/contentpackage/HR_Integration/integrationflows/EmployeeOnboarding'
      );

      const context = getTenantContext();
      expect(context.activePackageId).toBe('HR_Integration');
      expect(context.activeArtifactId).toBe('EmployeeOnboarding');
      expect(context.activeArtifactType).toBe('IFlow');
    });

    it('returns null activePackageId and null activeArtifactId on non-flow page', () => {
      setWindowLocation('https://my-tenant.integrationsuite.cfapps.eu10.hana.ondemand.com/shell/monitoring/Messages');

      const context = getTenantContext();
      expect(context.activePackageId).toBeNull();
      expect(context.activeArtifactId).toBeNull();
    });

    it('extracts artifact title from DOM headers as fallback when URL does not include artifact', () => {
      setWindowLocation('https://my-tenant.integrationsuite.cfapps.eu10.hana.ondemand.com/shell/design');

      // Inject DOM header
      const titleSpan = document.createElement('span');
      titleSpan.className = 'sapUxAPObjectPageHeaderTitleText';
      titleSpan.textContent = 'OrdersDispatchFlow (Read-Only)';
      document.body.appendChild(titleSpan);

      const domArtifact = extractArtifactFromDOM();
      expect(domArtifact).toBe('OrdersDispatchFlow');

      const context = getTenantContext();
      expect(context.activeArtifactId).toBe('OrdersDispatchFlow');
      expect(context.activeArtifactType).toBe('IFlow');
    });
  });

  describe('detectEnvironmentTier', () => {
    it('accurately identifies DEV, QA, and PRD tiers with proper colors', () => {
      const dev = detectEnvironmentTier('dev-tenant.cpi.hana.ondemand.com');
      expect(dev.tier).toBe('DEV');
      expect(dev.color).toBe('#30d158');

      const qa = detectEnvironmentTier('qa-tenant.cpi.hana.ondemand.com');
      expect(qa.tier).toBe('QA');
      expect(qa.color).toBe('#ffd60a');

      const prd = detectEnvironmentTier('prod-tenant.cpi.hana.ondemand.com');
      expect(prd.tier).toBe('PRD');
      expect(prd.color).toBe('#ff453a');

      const unknown = detectEnvironmentTier('custom-company.example.com');
      expect(unknown.tier).toBe('UNKNOWN');
      expect(unknown.color).toBe('#0a84ff');
    });
  });
});
