import { describe, it, expect, vi, beforeEach } from 'vitest';
import { KeystoreMonitor, type RawKeystoreItem } from '../src/content/cpi/keystoreMonitor';
import { CpiApiClient } from '../src/content/cpi/api';

describe('KeystoreMonitor', () => {
  beforeEach(() => {
    KeystoreMonitor.clearCache();
    vi.restoreAllMocks();
  });

  describe('parseSapDate', () => {
    it('handles null, undefined, and empty string', () => {
      expect(KeystoreMonitor.parseSapDate(null)).toEqual({ iso: '', ms: null });
      expect(KeystoreMonitor.parseSapDate(undefined)).toEqual({ iso: '', ms: null });
      expect(KeystoreMonitor.parseSapDate('')).toEqual({ iso: '', ms: null });
    });

    it('parses numeric epoch timestamps', () => {
      const ts = 1732579200000;
      const res = KeystoreMonitor.parseSapDate(ts);
      expect(res.ms).toBe(ts);
      expect(res.iso).toBe(new Date(ts).toISOString());
    });

    it('parses standard ISO date strings', () => {
      const isoStr = '2026-11-26T12:00:00.000Z';
      const res = KeystoreMonitor.parseSapDate(isoStr);
      expect(res.iso).toBe(isoStr);
      expect(res.ms).toBe(new Date(isoStr).getTime());
    });

    it('parses SAP OData v2 /Date(1234567890000)/ strings', () => {
      const ms = 1764115200000;
      const odataStr = `/Date(${ms})/`;
      const res = KeystoreMonitor.parseSapDate(odataStr);
      expect(res.ms).toBe(ms);
      expect(res.iso).toBe(new Date(ms).toISOString());
    });

    it('parses SAP OData v2 with timezone offset /Date(1234567890000+0000)/', () => {
      const ms = 1764115200000;
      const odataStr = `/Date(${ms}+0000)/`;
      const res = KeystoreMonitor.parseSapDate(odataStr);
      expect(res.ms).toBe(ms);
      expect(res.iso).toBe(new Date(ms).toISOString());
    });

    it('handles unparseable date strings gracefully', () => {
      const bad = 'not-a-valid-date-string-1234';
      const res = KeystoreMonitor.parseSapDate(bad);
      expect(res.ms).toBeNull();
      expect(res.iso).toBe(bad);
    });
  });

  describe('classifyExpiry', () => {
    it('classifies null or NaN as unknown', () => {
      expect(KeystoreMonitor.classifyExpiry(null)).toBe('unknown');
      expect(KeystoreMonitor.classifyExpiry(NaN)).toBe('unknown');
    });

    it('classifies negative days as expired', () => {
      expect(KeystoreMonitor.classifyExpiry(-1)).toBe('expired');
      expect(KeystoreMonitor.classifyExpiry(-100)).toBe('expired');
    });

    it('classifies 0 to 30 days as critical', () => {
      expect(KeystoreMonitor.classifyExpiry(0)).toBe('critical');
      expect(KeystoreMonitor.classifyExpiry(15)).toBe('critical');
      expect(KeystoreMonitor.classifyExpiry(30)).toBe('critical');
    });

    it('classifies 31 to 90 days as warning', () => {
      expect(KeystoreMonitor.classifyExpiry(31)).toBe('warning');
      expect(KeystoreMonitor.classifyExpiry(60)).toBe('warning');
      expect(KeystoreMonitor.classifyExpiry(90)).toBe('warning');
    });

    it('classifies > 90 days as healthy', () => {
      expect(KeystoreMonitor.classifyExpiry(91)).toBe('healthy');
      expect(KeystoreMonitor.classifyExpiry(365)).toBe('healthy');
    });
  });

  describe('processEntries', () => {
    const fixedNow = new Date('2026-11-23T00:00:00.000Z').getTime();
    const DAY_MS = 86400000;

    it('processes and aggregates mixed certificate statuses correctly', () => {
      const mockRaw: RawKeystoreItem[] = [
        {
          Alias: 'cert-expired',
          ValidNotAfter: new Date(fixedNow - 5 * DAY_MS).toISOString(),
          KeyType: 'Certificate',
        },
        {
          Alias: 'cert-healthy',
          ValidNotAfter: new Date(fixedNow + 120 * DAY_MS).toISOString(),
          KeyType: 'KeyPair',
        },
        {
          Alias: 'cert-critical',
          ValidNotAfter: new Date(fixedNow + 10 * DAY_MS).toISOString(),
          KeyType: 'Certificate',
        },
        {
          Alias: 'cert-warning',
          ValidNotAfter: new Date(fixedNow + 45 * DAY_MS).toISOString(),
          KeyType: 'Certificate',
        },
        {
          Alias: 'cert-corrupt',
          ValidNotAfter: 'invalid-date',
          KeyType: 'Certificate',
        },
      ];

      const summary = KeystoreMonitor.processEntries(mockRaw, fixedNow);

      expect(summary.expiredCount).toBe(1);
      expect(summary.criticalCount).toBe(1);
      expect(summary.warningCount).toBe(1);
      expect(summary.healthyCount).toBe(1);
      expect(summary.unknownCount).toBe(1);
      expect(summary.hasAlerts).toBe(true);

      // Verify sorting: expired first, then critical, warning, unknown, healthy
      const aliasesInOrder = summary.entries.map((e) => e.alias);
      expect(aliasesInOrder).toEqual([
        'cert-expired',
        'cert-critical',
        'cert-warning',
        'cert-corrupt',
        'cert-healthy',
      ]);

      const expiredEntry = summary.entries.find((e) => e.alias === 'cert-expired');
      expect(expiredEntry?.status).toBe('expired');
      expect(expiredEntry?.daysRemaining).toBe(-5);

      const criticalEntry = summary.entries.find((e) => e.alias === 'cert-critical');
      expect(criticalEntry?.status).toBe('critical');
      expect(criticalEntry?.daysRemaining).toBe(10);
    });

    it('reports hasAlerts false when all certificates are healthy', () => {
      const mockRaw: RawKeystoreItem[] = [
        {
          Alias: 'cert-prod-1',
          ValidNotAfter: new Date(fixedNow + 180 * DAY_MS).toISOString(),
          KeyType: 'Certificate',
        },
        {
          Alias: 'cert-prod-2',
          ValidNotAfter: new Date(fixedNow + 300 * DAY_MS).toISOString(),
          KeyType: 'KeyPair',
        },
      ];

      const summary = KeystoreMonitor.processEntries(mockRaw, fixedNow);
      expect(summary.hasAlerts).toBe(false);
      expect(summary.expiredCount).toBe(0);
      expect(summary.criticalCount).toBe(0);
      expect(summary.warningCount).toBe(0);
      expect(summary.healthyCount).toBe(2);
    });
  });

  describe('fetchSummary', () => {
    it('fetches from OData v2 format with results array and caches result', async () => {
      const mockODataResp = {
        d: {
          results: [
            {
              Alias: 'sap_cloud_cert',
              ValidNotAfter: '/Date(1795564800000)/',
              ValidNotBefore: '/Date(1732579200000)/',
              KeyType: 'Certificate',
            },
          ],
        },
      };

      const fetchSpy = vi.spyOn(CpiApiClient, 'fetch').mockResolvedValue(mockODataResp);

      const summary1 = await KeystoreMonitor.fetchSummary();
      expect(summary1.entries.length).toBe(1);
      expect(summary1.entries[0]!.alias).toBe('sap_cloud_cert');
      expect(fetchSpy).toHaveBeenCalledTimes(1);

      // Verify cached call does not trigger fetch again
      const summary2 = await KeystoreMonitor.fetchSummary();
      expect(summary2).toBe(summary1);
      expect(fetchSpy).toHaveBeenCalledTimes(1);

      // Force refresh bypasses cache
      await KeystoreMonitor.fetchSummary(true);
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });

    it('falls back to secondary endpoint when primary fails', async () => {
      const fetchSpy = vi.spyOn(CpiApiClient, 'fetch');
      fetchSpy.mockRejectedValueOnce(new Error('404 Not Found'));
      fetchSpy.mockResolvedValueOnce({
        d: {
          results: [
            {
              Alias: 'fallback-cert',
              ValidNotAfter: '2027-01-01T00:00:00Z',
              KeyType: 'Certificate',
            },
          ],
        },
      });

      const summary = await KeystoreMonitor.fetchSummary();
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(summary.entries.length).toBe(1);
      expect(summary.entries[0]!.alias).toBe('fallback-cert');
    });

    it('returns empty summary with hasAlerts false if all candidate endpoints fail', async () => {
      vi.spyOn(CpiApiClient, 'fetch').mockRejectedValue(new Error('Network error'));

      const summary = await KeystoreMonitor.fetchSummary();
      expect(summary.entries.length).toBe(0);
      expect(summary.hasAlerts).toBe(false);
    });
  });
});
