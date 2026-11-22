/**
 * Core SAP CPI OData API Client.
 * Handles authenticated requests within the active browser session,
 * CSRF token fetching with caching and auto-retry, and timeout guards.
 */

import { logger } from '../../common/logger';

export interface CpiFetchOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'HEAD';
  headers?: Record<string, string>;
  body?: string | FormData | Blob;
  useCsrf?: boolean;
  timeoutMs?: number;
}

export class CpiApiClient {
  private static cachedCsrfToken: string | null = null;
  private static csrfFetchingPromise: Promise<string | null> | null = null;

  /**
   * Fetches or refreshes the SAP CSRF token using X-CSRF-Token: Fetch.
   */
  public static async getCsrfToken(forceRefresh = false): Promise<string | null> {
    if (!forceRefresh && this.cachedCsrfToken) {
      return this.cachedCsrfToken;
    }

    if (this.csrfFetchingPromise && !forceRefresh) {
      return this.csrfFetchingPromise;
    }

    this.csrfFetchingPromise = (async () => {
      try {
        const endpoints = [
          '/api/1.0/user',
          '/itspaces/api/1.0/user',
          '/odata/api/v1/',
          '/itspaces/odata/api/v1/',
        ];

        for (const endpoint of endpoints) {
          try {
            const resp = await fetch(endpoint, {
              method: 'HEAD',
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
   * Executes an authenticated fetch request against SAP Cloud Integration OData APIs.
   */
  public static async fetch<T = unknown>(url: string, options: CpiFetchOptions = {}): Promise<T> {
    const { method = 'GET', headers = {}, body, useCsrf = false, timeoutMs = 25000 } = options;

    const customAccept = Object.keys(headers).find((k) => k.toLowerCase() === 'accept');
    const reqHeaders: Record<string, string> = {
      Accept: customAccept ? headers[customAccept]! : 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
      ...headers,
    };

    if (useCsrf || method !== 'GET') {
      const csrf = await this.getCsrfToken();
      if (csrf) {
        reqHeaders['X-CSRF-Token'] = csrf;
      }
    }

    if (body && typeof body === 'string' && !reqHeaders['Content-Type']) {
      reqHeaders['Content-Type'] = 'application/json;charset=UTF-8';
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    const cleanUrl =
      url.startsWith('http://') || url.startsWith('https://')
        ? url
        : url.replace(/^\/{2,}/, '/');

    try {
      let response = await fetch(cleanUrl, {
        method,
        headers: reqHeaders,
        body,
        credentials: 'same-origin',
        signal: controller.signal,
      });

      // Handle expired CSRF token (HTTP 403 Forbidden with x-csrf-token: Required)
      if (response.status === 403 && response.headers.get('x-csrf-token')?.toLowerCase() === 'required') {
        logger.info('[CpiApiClient] CSRF token expired, refreshing and retrying request...');
        const freshToken = await this.getCsrfToken(true);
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

      if (!response.ok) {
        const errorText = await response.text().catch(() => '');
        throw new Error(`HTTP ${response.status} ${response.statusText}: ${errorText.substring(0, 300)}`);
      }

      const contentType = response.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        return (await response.json()) as T;
      }

      return (await response.text()) as unknown as T;
    } finally {
      clearTimeout(timer);
    }
  }
}
