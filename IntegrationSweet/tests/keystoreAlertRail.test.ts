// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Drawer } from '../src/content/ui/drawer';
import { KeystoreMonitor, type KeystoreSummary } from '../src/content/cpi/keystoreMonitor';

describe('Keystore Rail Alert Dot & Navigation (R3)', () => {
  let drawer: Drawer;

  const healthySummary: KeystoreSummary = {
    entries: [
      {
        alias: 'cert_ok',
        validNotAfter: '2027-01-01T00:00:00.000Z',
        validNotAfterMs: Date.now() + 100 * 24 * 3600 * 1000,
        validNotBefore: '2024-01-01T00:00:00.000Z',
        validNotBeforeMs: Date.now() - 100 * 24 * 3600 * 1000,
        keyType: 'Certificate',
        daysRemaining: 100,
        status: 'healthy',
      },
    ],
    expiredCount: 0,
    criticalCount: 0,
    warningCount: 1,
    healthyCount: 1,
    unknownCount: 0,
    hasAlerts: true,
    timestamp: Date.now(),
  };

  const expiredSummary: KeystoreSummary = {
    ...healthySummary,
    expiredCount: 1,
    criticalCount: 0,
  };

  const criticalSummary: KeystoreSummary = {
    ...healthySummary,
    expiredCount: 0,
    criticalCount: 2,
  };

  beforeEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  afterEach(() => {
    if (drawer) {
      drawer.destroy();
    }
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('R3-T1: renders dedicated Keystore button (#ih-tab-btn-keystore) on the utility rail', () => {
    vi.spyOn(KeystoreMonitor, 'fetchSummary').mockResolvedValue(healthySummary);
    drawer = new Drawer();
    drawer.mount();

    const shadow = drawer.getShadowRoot();
    const keystoreBtn = shadow?.getElementById('ih-tab-btn-keystore');
    expect(keystoreBtn).not.toBeNull();
    expect(keystoreBtn?.classList.contains('ih-rail-btn')).toBe(true);
    expect(keystoreBtn?.getAttribute('title')).toContain('Keystore');
    expect(keystoreBtn?.querySelector('svg')).not.toBeNull();
  });

  it('R3-T2: appends pulsing red alert dot (.ih-rail-dot-alert) when certificates are expired', async () => {
    vi.spyOn(KeystoreMonitor, 'fetchSummary').mockResolvedValue(expiredSummary);
    drawer = new Drawer();
    drawer.mount();

    await drawer.checkKeystoreAlert();

    const shadow = drawer.getShadowRoot();
    const keystoreBtn = shadow?.getElementById('ih-tab-btn-keystore');
    const alertDot = keystoreBtn?.querySelector('.ih-rail-dot-alert');

    expect(alertDot).not.toBeNull();
    expect(alertDot?.classList.contains('ih-hidden')).toBe(false);
    expect(alertDot?.getAttribute('title')).toContain('Keystore Alert: 1 expired');
  });

  it('R3-T3: shows alert dot when certificates are expiring in <= 30 days (critical)', async () => {
    vi.spyOn(KeystoreMonitor, 'fetchSummary').mockResolvedValue(criticalSummary);
    drawer = new Drawer();
    drawer.mount();

    await drawer.checkKeystoreAlert();

    const shadow = drawer.getShadowRoot();
    const keystoreBtn = shadow?.getElementById('ih-tab-btn-keystore');
    const alertDot = keystoreBtn?.querySelector('.ih-rail-dot-alert');

    expect(alertDot).not.toBeNull();
    expect(alertDot?.classList.contains('ih-hidden')).toBe(false);
    expect(alertDot?.getAttribute('title')).toContain('2 expiring soon');
  });

  it('R3-T4: hides alert dot when certificates are healthy or warning (>30 days)', async () => {
    // Start with expired alert dot
    vi.spyOn(KeystoreMonitor, 'fetchSummary').mockResolvedValue(expiredSummary);
    drawer = new Drawer();
    drawer.mount();
    await drawer.checkKeystoreAlert();

    const shadow = drawer.getShadowRoot();
    const keystoreBtn = shadow?.getElementById('ih-tab-btn-keystore');
    expect(keystoreBtn?.querySelector('.ih-rail-dot-alert')?.classList.contains('ih-hidden')).toBe(false);

    // Now transition to healthy summary
    vi.spyOn(KeystoreMonitor, 'fetchSummary').mockResolvedValue(healthySummary);
    await drawer.checkKeystoreAlert();

    expect(keystoreBtn?.querySelector('.ih-rail-dot-alert')?.classList.contains('ih-hidden')).toBe(true);
  });

  it('R3-T5: clicking Keystore button switches tab and mounts KeystoreView', async () => {
    vi.spyOn(KeystoreMonitor, 'fetchSummary').mockResolvedValue(healthySummary);
    drawer = new Drawer();
    drawer.mount();

    const shadow = drawer.getShadowRoot();
    const keystoreBtn = shadow?.getElementById('ih-tab-btn-keystore') as HTMLButtonElement;
    expect(keystoreBtn).not.toBeNull();

    keystoreBtn.click();
    const contentEl = shadow?.getElementById('ih-drawer-content');
    await vi.waitFor(() => {
      expect(keystoreBtn.classList.contains('ih-rail-btn-active')).toBe(true);
      expect(contentEl?.querySelector('.ih-keystore-container, .ih-keystore-toolbar, .ih-keystore-loading')).not.toBeNull();
    });
  });

  it('R3-T6: handles API rejection gracefully without throwing or leaving corrupt state', async () => {
    vi.spyOn(KeystoreMonitor, 'fetchSummary').mockRejectedValue(new Error('503 Service Unavailable'));
    drawer = new Drawer();
    drawer.mount();

    // Should not throw
    await expect(drawer.checkKeystoreAlert()).resolves.not.toThrow();

    const shadow = drawer.getShadowRoot();
    const keystoreBtn = shadow?.getElementById('ih-tab-btn-keystore');
    expect(keystoreBtn).not.toBeNull();
    expect(keystoreBtn?.querySelector('.ih-rail-dot-alert')?.classList.contains('ih-hidden')).toBe(true);
  });
});
