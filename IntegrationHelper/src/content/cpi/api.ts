/**
 * Core SAP CPI OData & Operations API Client.
 * - urlExtension-aware CSRF fetching & single-flight deduplication
 * - Automatic 403 x-csrf-token: Required refresh & retry
 * - Concurrency limiter (cap 3) + 429/503 Retry-After exponential backoff
 * - External AbortSignal support for cancelling stale UI requests
 */

import { logger } from '../../common/logger';

export interface CpiFetchOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'HEAD';
  headers?: Record<string, string>;
  body?: string | FormData | Blob;
  useCsrf?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
  urlExtension?: string;
  maxRetries?: number;
  responseType?: 'auto' | 'json' | 'text' | 'arrayBuffer';
}

export class CpiHttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly statusText: string,
    public readonly bodyText: string
  ) {
    super(`HTTP ${status} ${statusText}: ${bodyText.substring(0, 300)}`);
    this.name = 'CpiHttpError';
  }
}

export function encodeODataKey(value: unknown): string {
  if (value === null || value === undefined) return '';
  const str = typeof value === 'string' ? value : String(value);
  if (!str) return '';
  return encodeURIComponent(str.replace(/'/g, "''"));
}

export function parseODataTimestampMs(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  const str = String(raw).trim();
  const odataMatch = str.match(/\/Date\((\d+)(?:[+-]\d+)?\)\//);
  if (odataMatch?.[1]) {
    const ms = parseInt(odataMatch[1], 10);
    return Number.isFinite(ms) ? ms : null;
  }
  const parsed = Date.parse(str);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseRetryAfterMs(headerVal: string | null): number | null {
  if (!headerVal) return null;
  const seconds = Number(headerVal);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(seconds * 1000, 15000);
  }
  const targetMs = Date.parse(headerVal);
  if (Number.isFinite(targetMs)) {
    return Math.min(Math.max(0, targetMs - Date.now()), 15000);
  }
  return null;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export class CpiApiClient {
  private static cachedCsrfToken: string | null = null;
  private static csrfFetchingPromise: Promise<string | null> | null = null;
  private static readonly concurrencyLimit = 3;
  private static activeRequests = 0;
  private static readonly waitQueue: Array<() => void> = [];

  private static async acquireSlot(): Promise<void> {
    if (this.activeRequests < this.concurrencyLimit) {
      this.activeRequests++;
      return;
    }
    return new Promise<void>((resolve) => {
      this.waitQueue.push(() => {
        this.activeRequests++;
        resolve();
      });
    });
  }

  private static releaseSlot(): void {
    this.activeRequests = Math.max(0, this.activeRequests - 1);
    const next = this.waitQueue.shift();
    if (next) next();
  }

  public static clearCsrfCache(): void {
    this.cachedCsrfToken = null;
  }

  /**
   * Fetches or refreshes the SAP CSRF token using X-CSRF-Token: Fetch.
   */
  public static async getCsrfToken(forceRefresh = false, urlExtension = ''): Promise<string | null> {
    if (!forceRefresh && this.cachedCsrfToken) {
      return this.cachedCsrfToken;
    }

    if (this.csrfFetchingPromise && !forceRefresh) {
      return this.csrfFetchingPromise;
    }

    const ext = urlExtension.replace(/^\/+|\/+$/g, '');
    const prefix = ext ? `/${ext}` : '';

    this.csrfFetchingPromise = (async () => {
      try {
        const endpoints = Array.from(
          new Set([
            `${prefix}/api/1.0/user`,
            '/api/1.0/user',
            '/itspaces/api/1.0/user',
            `${prefix}/odata/api/v1/`,
            '/odata/api/v1/',
            '/itspaces/odata/api/v1/',
          ])
        );

        for (const endpoint of endpoints) {
          try {
            const resp = await fetch(endpoint, {
              method: 'GET',
              headers: { 'X-CSRF-Token': 'Fetch' },
              credentials: 'same-origin',
              signal: AbortSignal.timeout(6000),
            });

            const token = resp.headers.get('x-csrf-token');
            if (token && token.toLowerCase() !== 'required') {
              this.cachedCsrfToken = token;
              return token;
            }
          } catch {
            // Try next candidate endpoint
          }
        }

        logger.warn('[CpiApiClient] Could not fetch CSRF token from candidate endpoints.');
        return null;
      } finally {
        this.csrfFetchingPromise = null;
      }
    })();

    return this.csrfFetchingPromise;
  }

  /**
   * Executes an authenticated fetch request against SAP Cloud Integration APIs
   * with concurrency limiting, CSRF retry, and 429/503 Retry-After backoff.
   */
  public static async fetch<T = unknown>(url: string, options: CpiFetchOptions = {}): Promise<T> {
    const {
      method = 'GET',
      headers = {},
      body,
      useCsrf = false,
      timeoutMs = 25000,
      signal,
      urlExtension = '',
      maxRetries = 2,
    } = options;

    const customAccept = Object.keys(headers).find((k) => k.toLowerCase() === 'accept');
    const reqHeaders: Record<string, string> = {
      Accept: customAccept ? headers[customAccept]! : 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
      ...headers,
    };

    if (useCsrf || method !== 'GET') {
      const csrf = await this.getCsrfToken(false, urlExtension);
      if (csrf) {
        reqHeaders['X-CSRF-Token'] = csrf;
      }
    }

    if (body && typeof body === 'string' && !reqHeaders['Content-Type']) {
      reqHeaders['Content-Type'] = 'application/json;charset=UTF-8';
    }

    const cleanUrl =
      url.startsWith('http://') || url.startsWith('https://')
        ? url
        : url.replace(/^\/{2,}/, '/');

    await this.acquireSlot();
    try {
      let attempt = 0;
      while (true) {
        if (signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        const onExternalAbort = () => controller.abort();
        signal?.addEventListener('abort', onExternalAbort, { once: true });

        try {
          let response = await fetch(cleanUrl, {
            method,
            headers: reqHeaders,
            body,
            credentials: 'same-origin',
            signal: controller.signal,
          });

          if (
            response.status === 403 &&
            response.headers.get('x-csrf-token')?.toLowerCase() === 'required'
          ) {
            logger.info('[CpiApiClient] CSRF token expired, refreshing and retrying request...');
            const freshToken = await this.getCsrfToken(true, urlExtension);
            if (freshToken) {
              reqHeaders['X-CSRF-Token'] = freshToken;
              response = await fetch(cleanUrl, {
                method,
                headers: reqHeaders,
                body,
                credentials: 'same-origin',
                signal: controller.signal,
              });
            }
          }

          if ((response.status === 429 || response.status === 503) && attempt < maxRetries) {
            attempt++;
            const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'));
            const delayMs = retryAfterMs ?? Math.pow(2, attempt) * 500;
            logger.warn(`[CpiApiClient] HTTP ${response.status} on ${cleanUrl}; retrying in ${delayMs}ms`);
            clearTimeout(timer);
            signal?.removeEventListener('abort', onExternalAbort);
            await sleep(delayMs, signal);
            continue;
          }

          if (!response.ok) {
            const errorText = await response.text().catch(() => '');
            throw new CpiHttpError(response.status, response.statusText, errorText);
          }

          if (options.responseType === 'arrayBuffer') {
            return (await response.arrayBuffer()) as unknown as T;
          }
          if (options.responseType === 'text') {
            return (await response.text()) as unknown as T;
          }
          if (options.responseType === 'json') {
            return (await response.json()) as T;
          }

          const contentType = response.headers.get('content-type') || '';
          if (contentType.includes('application/json')) {
            return (await response.json()) as T;
          }

          return (await response.text()) as unknown as T;
        } finally {
          clearTimeout(timer);
          signal?.removeEventListener('abort', onExternalAbort);
        }
      }
    } finally {
      this.releaseSlot();
    }
  }
}
