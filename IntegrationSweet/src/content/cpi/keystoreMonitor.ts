/**
 * Keystore Expiry Monitor for SAP Cloud Integration.
 * Queries OData /api/v1/KeystoreEntries to inspect SSL certificates and keypairs,
 * detects imminent or past expiration, and classifies severity.
 * Completely decoupled from DOM and SVG rendering.
 */

import { logger } from '../../common/logger';
import { CpiApiClient } from './api';

export type KeystoreStatus = 'expired' | 'critical' | 'warning' | 'healthy' | 'unknown';

export interface RawKeystoreItem {
  Alias?: string;
  ValidNotAfter?: string | number | null;
  ValidNotBefore?: string | number | null;
  KeyType?: string;
  [key: string]: unknown;
}

export interface KeystoreEntry {
  alias: string;
  validNotAfter: string;
  validNotAfterMs: number | null;
  validNotBefore: string;
  validNotBeforeMs: number | null;
  keyType: string;
  daysRemaining: number;
  status: KeystoreStatus;
}

export interface KeystoreSummary {
  entries: KeystoreEntry[];
  expiredCount: number;
  criticalCount: number;
  warningCount: number;
  healthyCount: number;
  unknownCount: number;
  hasAlerts: boolean;
  timestamp: number;
}

export class KeystoreMonitor {
  private static cache: KeystoreSummary | null = null;
  private static cacheTtlMs = 5 * 60 * 1000; // 5 minutes TTL
  private static lastFetchTime = 0;

  /**
   * Robustly parses SAP OData dates, supporting ISO strings, epoch milliseconds,
   * and OData v2 "/Date(1764115200000)/" formats.
   */
  public static parseSapDate(dateVal: string | number | null | undefined): { iso: string; ms: number | null } {
    if (dateVal === null || dateVal === undefined || dateVal === '') {
      return { iso: '', ms: null };
    }

    if (typeof dateVal === 'number') {
      const d = new Date(dateVal);
      return isNaN(d.getTime()) ? { iso: '', ms: null } : { iso: d.toISOString(), ms: d.getTime() };
    }

    const str = String(dateVal).trim();

    // Check OData v2 "/Date(1234567890000)/" or "/Date(1234567890000+0000)/"
    const odataMatch = str.match(/\/Date\((\d+)(?:[+-]\d+)?\)\//);
    if (odataMatch && odataMatch[1]) {
      const ms = parseInt(odataMatch[1], 10);
      const d = new Date(ms);
      return isNaN(d.getTime()) ? { iso: '', ms: null } : { iso: d.toISOString(), ms };
    }

    // Check standard ISO / date formats: must have digits or date structure
    if (/^\d{4}-\d{2}-\d{2}/.test(str) || /^[A-Za-z]{3}\s+\d{1,2}/.test(str)) {
      const parsed = new Date(str);
      if (!isNaN(parsed.getTime())) {
        return { iso: parsed.toISOString(), ms: parsed.getTime() };
      }
    }

    // Try generic Date.parse only if it looks like a valid date
    const parsed = new Date(str);
    if (!isNaN(parsed.getTime()) && parsed.getFullYear() >= 1990 && parsed.getFullYear() <= 2100) {
      return { iso: parsed.toISOString(), ms: parsed.getTime() };
    }

    return { iso: str, ms: null };
  }

  /**
   * Classifies remaining days into status tier:
   * - < 0: expired
   * - 0 to 30: critical
   * - 31 to 90: warning
   * - > 90: healthy
   */
  public static classifyExpiry(daysRemaining: number | null): KeystoreStatus {
    if (daysRemaining === null || isNaN(daysRemaining)) {
      return 'unknown';
    }
    if (daysRemaining < 0) {
      return 'expired';
    }
    if (daysRemaining <= 30) {
      return 'critical';
    }
    if (daysRemaining <= 90) {
      return 'warning';
    }
    return 'healthy';
  }

  /**
   * Calculates integer days remaining until expiry relative to a reference time.
   */
  public static calculateDaysRemaining(expiryMs: number | null, referenceMs: number = Date.now()): number {
    if (expiryMs === null || isNaN(expiryMs)) {
      return NaN;
    }
    return Math.floor((expiryMs - referenceMs) / (1000 * 60 * 60 * 24));
  }

  /**
   * Summarizes and sorts a list of raw keystore items from SAP OData API.
   */
  public static processEntries(
    rawItems: RawKeystoreItem[],
    referenceTimeMs: number = Date.now()
  ): KeystoreSummary {
    const entries: KeystoreEntry[] = [];
    let expiredCount = 0;
    let criticalCount = 0;
    let warningCount = 0;
    let healthyCount = 0;
    let unknownCount = 0;

    for (const item of rawItems) {
      const notAfter = this.parseSapDate(item.ValidNotAfter);
      const notBefore = this.parseSapDate(item.ValidNotBefore);
      const days = this.calculateDaysRemaining(notAfter.ms, referenceTimeMs);
      const status = this.classifyExpiry(isNaN(days) ? null : days);

      switch (status) {
        case 'expired':
          expiredCount++;
          break;
        case 'critical':
          criticalCount++;
          break;
        case 'warning':
          warningCount++;
          break;
        case 'healthy':
          healthyCount++;
          break;
        default:
          unknownCount++;
          break;
      }

      entries.push({
        alias: item.Alias || '(unnamed)',
        validNotAfter: notAfter.iso,
        validNotAfterMs: notAfter.ms,
        validNotBefore: notBefore.iso,
        validNotBeforeMs: notBefore.ms,
        keyType: item.KeyType || 'Unknown',
        daysRemaining: isNaN(days) ? -999999 : days,
        status,
      });
    }

    // Sort: expired first, then critical, warning, healthy, then ascending by daysRemaining
    entries.sort((a, b) => {
      const priority: Record<KeystoreStatus, number> = {
        expired: 0,
        critical: 1,
        warning: 2,
        unknown: 3,
        healthy: 4,
      };
      if (priority[a.status] !== priority[b.status]) {
        return priority[a.status] - priority[b.status];
      }
      return a.daysRemaining - b.daysRemaining;
    });

    return {
      entries,
      expiredCount,
      criticalCount,
      warningCount,
      healthyCount,
      unknownCount,
      hasAlerts: expiredCount > 0 || criticalCount > 0 || warningCount > 0,
      timestamp: referenceTimeMs,
    };
  }

  /**
   * Fetches keystore entries from SAP CPI OData endpoint with caching and fallback.
   */
  public static async fetchSummary(
    forceRefresh = false,
    urlExtension = '',
    signal?: AbortSignal
  ): Promise<KeystoreSummary> {
    const now = Date.now();
    if (!forceRefresh && this.cache && now - this.lastFetchTime < this.cacheTtlMs) {
      return this.cache;
    }

    const ext = urlExtension ? `${urlExtension.replace(/^\/+|\/+$/g, '')}/` : '';
    const candidateEndpoints = Array.from(
      new Set([
        `/${ext}odata/api/v1/KeystoreEntries?$format=json&$select=Alias,ValidNotAfter,ValidNotBefore,KeyType`,
        '/odata/api/v1/KeystoreEntries?$format=json&$select=Alias,ValidNotAfter,ValidNotBefore,KeyType',
        '/api/v1/KeystoreEntries?$format=json&$select=Alias,ValidNotAfter,ValidNotBefore,KeyType',
        '/itspaces/odata/api/v1/KeystoreEntries?$format=json&$select=Alias,ValidNotAfter,ValidNotBefore,KeyType',
      ])
    );

    let rawList: RawKeystoreItem[] = [];
    let lastError: unknown = null;

    for (const endpoint of candidateEndpoints) {
      if (signal?.aborted) break;
      try {
        const resp = await CpiApiClient.fetch<{ d?: { results?: RawKeystoreItem[] } } | RawKeystoreItem[]>(
          endpoint,
          { signal }
        );
        if (resp && typeof resp === 'object') {
          if ('d' in resp && resp.d && Array.isArray(resp.d.results)) {
            rawList = resp.d.results;
            break;
          } else if (Array.isArray(resp)) {
            rawList = resp;
            break;
          }
        }
      } catch (err) {
        lastError = err;
        logger.debug('[KeystoreMonitor] Endpoint failed:', endpoint, err);
      }
    }

    if (rawList.length === 0 && lastError) {
      logger.warn('[KeystoreMonitor] Failed to fetch Keystore entries from all candidate endpoints:', lastError);
    }

    const summary = this.processEntries(rawList, now);
    this.cache = summary;
    this.lastFetchTime = now;
    return summary;
  }

  /**
   * Clears the in-memory cache.
   */
  public static clearCache(): void {
    this.cache = null;
    this.lastFetchTime = 0;
  }
}
