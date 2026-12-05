// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { KeystoreView } from '../src/content/ui/keystoreView';
import { KeystoreMonitor, type KeystoreSummary } from '../src/content/cpi/keystoreMonitor';

describe('KeystoreView Component', () => {
  let container: HTMLDivElement;
  const mockSummary: KeystoreSummary = {
    entries: [
      {
        alias: 'alpha_cert',
        validNotAfter: '2026-12-01T00:00:00.000Z',
        validNotAfterMs: 1796083200000,
        validNotBefore: '2024-12-01T00:00:00.000Z',
        validNotBeforeMs: 1733011200000,
        keyType: 'Certificate',
        daysRemaining: 10,
        status: 'critical',
      },
      {
        alias: 'beta_keypair',
        validNotAfter: '2027-06-01T00:00:00.000Z',
        validNotAfterMs: 1811808000000,
        validNotBefore: '2025-06-01T00:00:00.000Z',
        validNotBeforeMs: 1748736000000,
        keyType: 'KeyPair',
        daysRemaining: 200,
        status: 'healthy',
      },
      {
        alias: 'gamma_expired',
        validNotAfter: '2026-11-01T00:00:00.000Z',
        validNotAfterMs: 1793491200000,
        validNotBefore: '2024-11-01T00:00:00.000Z',
        validNotBeforeMs: 1730419200000,
        keyType: 'Certificate',
        daysRemaining: -22,
        status: 'expired',
      },
    ],
    expiredCount: 1,
    criticalCount: 1,
    warningCount: 0,
    healthyCount: 1,
    unknownCount: 0,
    hasAlerts: true,
    timestamp: Date.now(),
  };

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    vi.restoreAllMocks();
  });

  it('mounts and renders toolbar, chips, and table entries', async () => {
    vi.spyOn(KeystoreMonitor, 'fetchSummary').mockResolvedValue(mockSummary);

    const view = new KeystoreView();
    await view.mount(container);

    const searchInput = container.querySelector('.ih-keystore-search') as HTMLInputElement;
    expect(searchInput).not.toBeNull();

    const chips = container.querySelectorAll('.ih-chip');
    expect(chips.length).toBe(5); // All, Expired, Critical, Warning, Healthy

    const rows = container.querySelectorAll('.ih-keystore-tbody tr');
    expect(rows.length).toBe(3);

    view.destroy();
  });

  it('filters entries when search input is typed', async () => {
    vi.spyOn(KeystoreMonitor, 'fetchSummary').mockResolvedValue(mockSummary);

    const view = new KeystoreView();
    await view.mount(container);

    const searchInput = container.querySelector('.ih-keystore-search') as HTMLInputElement;
    searchInput.value = 'alpha';
    searchInput.dispatchEvent(new Event('input'));

    const rows = container.querySelectorAll('.ih-keystore-tbody tr');
    expect(rows.length).toBe(1);
    expect(rows[0]!.textContent).toContain('alpha_cert');

    view.destroy();
  });

  it('filters entries when status chip is clicked', async () => {
    vi.spyOn(KeystoreMonitor, 'fetchSummary').mockResolvedValue(mockSummary);

    const view = new KeystoreView();
    await view.mount(container);

    // Find and click the 'Expired' chip
    const chips = Array.from(container.querySelectorAll('.ih-chip')) as HTMLButtonElement[];
    const expiredChip = chips.find((c) => c.textContent?.includes('Expired'));
    expect(expiredChip).toBeDefined();
    expiredChip!.click();

    const rows = container.querySelectorAll('.ih-keystore-tbody tr');
    expect(rows.length).toBe(1);
    expect(rows[0]!.textContent).toContain('gamma_expired');

    view.destroy();
  });

  it('sorts entries when column headers are clicked', async () => {
    vi.spyOn(KeystoreMonitor, 'fetchSummary').mockResolvedValue(mockSummary);

    const view = new KeystoreView();
    await view.mount(container);

    // Click Alias header to sort by alias ascending
    const ths = Array.from(container.querySelectorAll('th')) as HTMLTableCellElement[];
    const aliasTh = ths.find((th) => th.textContent?.includes('Alias'));
    expect(aliasTh).toBeDefined();

    aliasTh!.click(); // Sort ascending
    let rows = container.querySelectorAll('.ih-keystore-tbody tr');
    expect(rows[0]!.textContent).toContain('alpha_cert');
    expect(rows[2]!.textContent).toContain('gamma_expired');

    aliasTh!.click(); // Sort descending
    rows = container.querySelectorAll('.ih-keystore-tbody tr');
    expect(rows[0]!.textContent).toContain('gamma_expired');
    expect(rows[2]!.textContent).toContain('alpha_cert');

    view.destroy();
  });

  it('displays empty state message when no entries match filter', async () => {
    vi.spyOn(KeystoreMonitor, 'fetchSummary').mockResolvedValue(mockSummary);

    const view = new KeystoreView();
    await view.mount(container);

    const searchInput = container.querySelector('.ih-keystore-search') as HTMLInputElement;
    searchInput.value = 'non-existent-search-term-xyz';
    searchInput.dispatchEvent(new Event('input'));

    const rows = container.querySelectorAll('.ih-keystore-tbody tr');
    expect(rows.length).toBe(1);
    expect(rows[0]!.textContent).toContain('No keystore entries match current filter.');

    view.destroy();
  });

  it('renders error message when fetchSummary fails', async () => {
    vi.spyOn(KeystoreMonitor, 'fetchSummary').mockRejectedValue(new Error('Network error'));

    const view = new KeystoreView();
    await view.mount(container);

    expect(container.innerHTML).toContain('Failed to load keystore entries');
    expect(container.querySelector('.ih-btn-refresh')).not.toBeNull();

    view.destroy();
  });
});
