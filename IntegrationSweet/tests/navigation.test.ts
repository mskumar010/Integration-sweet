// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  NavigationManager,
  navigationManager,
  normalizeUrlExtension,
  type NavigationTarget,
} from '../src/common/navigation';

describe('NavigationManager Subsystem (M1 / F3, F4, F5)', () => {
  let nav: NavigationManager;

  beforeEach(() => {
    nav = new NavigationManager();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('normalizeUrlExtension', () => {
    it('handles empty or undefined extensions', () => {
      expect(normalizeUrlExtension('')).toBe('');
      expect(normalizeUrlExtension(undefined)).toBe('');
      expect(normalizeUrlExtension('   ')).toBe('');
    });

    it('ensures trailing slash and removes leading slash', () => {
      expect(normalizeUrlExtension('itspaces')).toBe('itspaces/');
      expect(normalizeUrlExtension('itspaces/')).toBe('itspaces/');
      expect(normalizeUrlExtension('/itspaces/')).toBe('itspaces/');
      expect(normalizeUrlExtension('///itspaces///')).toBe('itspaces///');
    });
  });

  describe('buildMonitorMessagesUrl (F4)', () => {
    it('generates standard Monitor Message Processing URL with default options', () => {
      const url = nav.buildMonitorMessagesUrl({
        artifactId: 'OrderProcessor_Flow',
      });

      expect(url.startsWith('/shell/monitoring/Messages/')).toBe(true);

      const encodedPayload = url.replace('/shell/monitoring/Messages/', '');
      const decodedJson = JSON.parse(decodeURIComponent(encodedPayload));

      expect(decodedJson).toEqual({
        status: 'ALL',
        packageId: 'ALL',
        artifactIds: ['OrderProcessor_Flow'],
        type: 'ALL',
        time: 'PASTHOUR',
      });
    });

    it('handles urlExtension properly for Neo / itspaces', () => {
      const url = nav.buildMonitorMessagesUrl({
        artifactId: 'PaymentService',
        urlExtension: 'itspaces/',
      });

      expect(url.startsWith('/itspaces/shell/monitoring/Messages/')).toBe(true);
      const encodedPayload = url.replace('/itspaces/shell/monitoring/Messages/', '');
      const decodedJson = JSON.parse(decodeURIComponent(encodedPayload));
      expect(decodedJson.artifactIds).toEqual(['PaymentService']);
    });

    it('supports custom options and edge runtimeLocationId', () => {
      const url = nav.buildMonitorMessagesUrl({
        artifactId: 'InventorySync',
        status: 'FAILED',
        packageId: 'SCM_PKG',
        time: 'PAST24HOURS',
        type: 'IFlow',
        runtimeLocationId: 'edge-cluster-01',
      });

      const encodedPayload = url.replace('/shell/monitoring/Messages/', '');
      const decodedJson = JSON.parse(decodeURIComponent(encodedPayload));

      expect(decodedJson).toEqual({
        status: 'FAILED',
        packageId: 'SCM_PKG',
        artifactIds: ['InventorySync'],
        type: 'IFlow',
        time: 'PAST24HOURS',
        edge: { runtimeLocationId: 'edge-cluster-01' },
      });
    });
  });

  describe('buildManageContentUrl (F5)', () => {
    it('generates standard Manage Integration Content URL', () => {
      const url = nav.buildManageContentUrl({
        artifactId: 'CustomerBilling_Flow',
      });

      expect(url.startsWith('/shell/monitoring/Artifacts/')).toBe(true);

      const encodedPayload = url.replace('/shell/monitoring/Artifacts/', '');
      const decodedJson = JSON.parse(decodeURIComponent(encodedPayload));

      expect(decodedJson).toEqual({
        artifact: 'CustomerBilling_Flow',
      });
    });

    it('includes urlExtension prefix when provided', () => {
      const url = nav.buildManageContentUrl({
        artifactId: 'CustomerBilling_Flow',
        urlExtension: 'itspaces',
      });

      expect(url.startsWith('/itspaces/shell/monitoring/Artifacts/')).toBe(true);
    });
  });

  describe('buildPackageDesignUrl', () => {
    it('generates package design URL with default ARTIFACTS section', () => {
      const url = nav.buildPackageDesignUrl({
        packageId: 'ECommerce_Core',
      });

      expect(url).toBe('/shell/design/contentpackage/ECommerce_Core?section=ARTIFACTS');
    });

    it('encodes special characters in packageId and supports custom section', () => {
      const url = nav.buildPackageDesignUrl({
        packageId: 'Pkg with spaces & special',
        section: 'DOCUMENTS',
        urlExtension: 'itspaces/',
      });

      expect(url).toBe('/itspaces/shell/design/contentpackage/Pkg%20with%20spaces%20%26%20special?section=DOCUMENTS');
    });
  });

  describe('Navigation Target Factories & Dispatch (F3)', () => {
    it('openInNewTab invokes window.open with _blank and security attributes', () => {
      const openSpy = vi.spyOn(window, 'open').mockReturnValue({} as Window);

      const res = nav.openInNewTab('/shell/monitoring/Messages/test');
      expect(res).not.toBeNull();
      expect(openSpy).toHaveBeenCalledWith('/shell/monitoring/Messages/test', '_blank', 'noopener,noreferrer');
    });

    it('openInNewTab returns null if targetUrl is empty', () => {
      const openSpy = vi.spyOn(window, 'open');
      const res = nav.openInNewTab('');
      expect(res).toBeNull();
      expect(openSpy).not.toHaveBeenCalled();
    });

    it('createMonitorMessagesTarget creates a functional NavigationTarget', () => {
      const openSpy = vi.spyOn(window, 'open').mockReturnValue({} as Window);

      const target: NavigationTarget = nav.createMonitorMessagesTarget({
        artifactId: 'Flow_A',
      });

      expect(target.type).toBe('MONITOR_MESSAGES');
      expect(target.title).toContain('Flow_A');
      expect(target.url).toContain('/shell/monitoring/Messages/');

      target.openInNewTab();
      expect(openSpy).toHaveBeenCalledWith(target.url, '_blank', 'noopener,noreferrer');
    });

    it('createManageContentTarget creates a functional NavigationTarget', () => {
      const openSpy = vi.spyOn(window, 'open').mockReturnValue({} as Window);

      const target: NavigationTarget = nav.createManageContentTarget({
        artifactId: 'Flow_B',
      });

      expect(target.type).toBe('MANAGE_CONTENT');
      expect(target.title).toContain('Flow_B');
      expect(target.url).toContain('/shell/monitoring/Artifacts/');

      target.openInNewTab();
      expect(openSpy).toHaveBeenCalledWith(target.url, '_blank', 'noopener,noreferrer');
    });

    it('createPackageDesignTarget creates a functional NavigationTarget', () => {
      const target = nav.createPackageDesignTarget({
        packageId: 'Pkg_A',
      });

      expect(target.type).toBe('PACKAGE_DESIGN');
      expect(target.title).toContain('Pkg_A');
      expect(target.url).toContain('/contentpackage/Pkg_A');
    });

    it('openInModal dispatches ih-open-modal-navigation event by default', () => {
      const eventSpy = vi.fn();
      window.addEventListener('ih-open-modal-navigation', eventSpy);

      nav.openInModal('/shell/monitoring/Artifacts/test');

      expect(eventSpy).toHaveBeenCalledTimes(1);
      const call = eventSpy.mock.calls[0];
      expect(call).toBeDefined();
      const customEvent = call![0] as CustomEvent;
      expect(customEvent.detail.url).toBe('/shell/monitoring/Artifacts/test');

      window.removeEventListener('ih-open-modal-navigation', eventSpy);
    });

    it('openInModal delegates to registered modalHandler when provided', () => {
      const modalHandler = vi.fn();
      nav.registerModalHandler(modalHandler);
      expect(nav.getModalHandler()).toBe(modalHandler);

      const target = nav.createMonitorMessagesTarget({ artifactId: 'Flow_C' });
      target.openInModal!();

      expect(modalHandler).toHaveBeenCalledWith(target.url, expect.anything());

      nav.registerModalHandler(null);
      expect(nav.getModalHandler()).toBeNull();
    });

    it('singleton navigationManager instance is exported and functional', () => {
      expect(navigationManager).toBeInstanceOf(NavigationManager);
      const url = navigationManager.buildManageContentUrl({ artifactId: 'SingletonFlow' });
      expect(url).toContain('SingletonFlow');
    });
  });
});
