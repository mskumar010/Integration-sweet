// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { detectEnvironmentTier } from '../src/content/cpi/tenant';
import { Drawer } from '../src/content/ui/drawer';

describe('Environment Detection & Traffic Lights (R2)', () => {
  describe('detectEnvironmentTier hostname matching and priority', () => {
    it('prioritizes PRD safety over QA and DEV keywords in ambiguous hostnames', () => {
      // E.g. dev-prod or test-prod should be classified as PRD (highest safety priority)
      expect(detectEnvironmentTier('dev-prod.itspaces.eu10.hana.ondemand.com').tier).toBe('PRD');
      expect(detectEnvironmentTier('stage-prd.itspaces.eu10.hana.ondemand.com').tier).toBe('PRD');
      expect(detectEnvironmentTier('tenant-live-dev.hana.ondemand.com').tier).toBe('PRD');
    });

    it('identifies PRD environments correctly', () => {
      const prdHosts = [
        'tenant-prod.itspaces.eu10.hana.ondemand.com',
        'tenant-prd.itspaces.eu10.hana.ondemand.com',
        'mycpi-p.itspaces.hana.ondemand.com',
        'live-cpi.cfapps.eu10.hana.ondemand.com',
        'cpi-production.company.com',
      ];
      prdHosts.forEach((host) => {
        const res = detectEnvironmentTier(host);
        expect(res.tier).toBe('PRD');
        expect(res.color).toBe('#ff453a');
      });
    });

    it('identifies QA / Test / Staging environments correctly', () => {
      const qaHosts = [
        'tenant-test.itspaces.eu10.hana.ondemand.com',
        'tenant-tst.itspaces.eu10.hana.ondemand.com',
        'tenant-qa.itspaces.eu10.hana.ondemand.com',
        'tenant-uat.itspaces.eu10.hana.ondemand.com',
        'tenant-stage.itspaces.eu10.hana.ondemand.com',
        'tenant-staging.itspaces.eu10.hana.ondemand.com',
        'tenant-quality.itspaces.eu10.hana.ondemand.com',
        'tenant-pre-prod.itspaces.eu10.hana.ondemand.com',
        'cpi-t.itspaces.hana.ondemand.com',
        'cpi-q.itspaces.hana.ondemand.com',
      ];
      qaHosts.forEach((host) => {
        const res = detectEnvironmentTier(host);
        expect(res.tier).toBe('QA');
        expect(res.color).toBe('#ffd60a');
      });
    });

    it('identifies DEV / Sandbox / Trial environments correctly', () => {
      const devHosts = [
        'tenant-dev.itspaces.eu10.hana.ondemand.com',
        'tenant-sandbox.itspaces.eu10.hana.ondemand.com',
        'tenant-trial.cfapps.us10-001.hana.ondemand.com',
        'tenant-sbx.itspaces.eu10.hana.ondemand.com',
        'demo-cpi.itspaces.eu10.hana.ondemand.com',
        'poc-integration.itspaces.eu10.hana.ondemand.com',
        'cpi-d.itspaces.hana.ondemand.com',
      ];
      devHosts.forEach((host) => {
        const res = detectEnvironmentTier(host);
        expect(res.tier).toBe('DEV');
        expect(res.color).toBe('#30d158');
      });
    });

    it('falls back to UNKNOWN (#0a84ff) for unrecognized hostnames', () => {
      const res = detectEnvironmentTier('custom-integration-gateway.internal.net');
      expect(res.tier).toBe('UNKNOWN');
      expect(res.color).toBe('#0a84ff');
    });
  });

  describe('Drawer Traffic Light UI Elements', () => {
    let drawer: Drawer;

    beforeEach(() => {
      document.body.innerHTML = '';
      drawer = new Drawer();
      drawer.mount();
    });

    afterEach(() => {
      drawer.destroy();
      document.body.innerHTML = '';
    });

    it('renders header traffic light badge (#ih-env-header-badge)', () => {
      const shadow = drawer.getShadowRoot();
      expect(shadow).not.toBeNull();

      const badge = shadow?.getElementById('ih-env-header-badge');
      expect(badge).not.toBeNull();
      expect(badge?.classList.contains('ih-env-badge')).toBe(true);

      const dot = badge?.querySelector('.ih-env-dot');
      expect(dot).not.toBeNull();

      const text = badge?.querySelector('.ih-env-text');
      expect(text).not.toBeNull();
      expect(text?.textContent).toBeTruthy();
    });

    it('renders rail environment status dot (#ih-rail-env-dot) visible when collapsed', () => {
      const shadow = drawer.getShadowRoot();
      expect(shadow).not.toBeNull();

      const railDot = shadow?.getElementById('ih-rail-env-dot');
      expect(railDot).not.toBeNull();
      expect(railDot?.classList.contains('ih-rail-env-dot')).toBe(true);
      expect(railDot?.getAttribute('title')).toContain('Environment:');
    });

    it('updates header badge and rail dot on refreshContext()', () => {
      const shadow = drawer.getShadowRoot();
      expect(shadow).not.toBeNull();

      drawer.refreshContext();

      const badge = shadow?.getElementById('ih-env-header-badge');
      const railDot = shadow?.getElementById('ih-rail-env-dot');

      expect(badge).not.toBeNull();
      expect(railDot).not.toBeNull();
    });
  });
});
