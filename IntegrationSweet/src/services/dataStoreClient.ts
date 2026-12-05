/**
 * In-Browser Data Store & JMS OData Client for SAP Cloud Integration.
 *
 * Interacts with SAP CPI OData APIs:
 * - Data Store entries and raw payloads:
 *     /api/v1/DataStoreEntries(DataStoreName='...',Id='...')/$value
 * - Version-aware JMS queues and messages:
 *     Runtime >= 7.52: /api/v1/MessagingMessages(jmsMessageId=...,queueName=...)/$value
 *     Runtime < 7.52:  /api/v1/QueueMessages(MessageId=...,QueueName=...)/$value
 * - Safe payload decoding (base64 & UTF-8) and formatting (via lossless prettifier).
 * - Request queue limiting and 429/503 exponential backoff protection.
 */

import {
  decompressStreamBytes,
  extractZipEntries,
  isGzipBytes,
  isZipBytes,
  tryDecodeBase64ToBytes,
} from '../common/archiveDecompressor';
import { logger } from '../common/logger';
import { prettifyPayload, PayloadType } from '../common/formatter';
import { CpiApiClient } from '../content/cpi/api';

export type PayloadFormatType = PayloadType;

export interface ArchivePayloadFile {
  name: string;
  decoded: string;
  formatted: string;
}

export interface FormattedPayloadResult {
  raw: string;
  decoded: string;
  formatted: string;
  isBase64: boolean;
  payloadType: PayloadFormatType;
  formattedChanged: boolean;
  sizeBytes: number;
  archiveFiles?: ArchivePayloadFile[];
}

export interface PayloadResult extends FormattedPayloadResult {
  source: 'DataStore' | 'JMS';
  identifier: string;
  timestamp: number;
}

export interface DataStoreEntrySummary {
  id: string;
  dataStoreName: string;
  type?: string;
  messageId?: string;
  retainUntil?: string | null;
  expiresAt?: string | null;
  createdAt?: string | null;
  [key: string]: unknown;
}

export interface JmsQueueSummary {
  queueName: string;
  messageCount?: number;
  capacity?: number;
  status?: string;
  [key: string]: unknown;
}

export interface JmsMessageSummary {
  messageId: string;
  queueName: string;
  timestamp?: string | null;
  size?: number;
  [key: string]: unknown;
}

export interface DataStoreClientOptions {
  basePath?: string;
  runtimeVersion?: string;
  concurrencyLimit?: number;
}

/**
 * Escapes single quotes for OData string literals and URI-encodes the value.
 */
export function encodeODataKey(value: unknown): string {
  if (value === null || value === undefined) return '';
  const str = typeof value === 'string' ? value : String(value);
  if (!str) return '';
  return encodeURIComponent(str.replace(/'/g, "''"));
}

/**
 * Compares two semantic version strings (e.g. "7.52.0" vs "7.52").
 * Returns 1 if v1 > v2, -1 if v1 < v2, 0 if equal.
 */
export function compareVersions(v1: string, v2: string): number {
  const parseParts = (v: string): number[] => {
    return (v || '')
      .replace(/[^0-9.]/g, '')
      .split('.')
      .map((part) => parseInt(part, 10) || 0);
  };

  const parts1 = parseParts(v1);
  const parts2 = parseParts(v2);
  const maxLength = Math.max(parts1.length, parts2.length);

  for (let i = 0; i < maxLength; i++) {
    const num1 = parts1[i] ?? 0;
    const num2 = parts2[i] ?? 0;
    if (num1 > num2) return 1;
    if (num1 < num2) return -1;
  }

  return 0;
}

/**
 * Safely checks if a given string is base64 encoded and decodes it to UTF-8 (or Latin-1 fallback).
 * Handles multiline base64, URL-safe base64 (-/_), and rejects non-printable binary blobs.
 */
export function safeBase64Decode(input: string): { decoded: string; isBase64: boolean } {
  if (typeof input !== 'string') {
    return { decoded: String(input ?? ''), isBase64: false };
  }

  // If input contains spaces but no newlines, it's natural text with words (e.g. "Recovered payload")
  if (input.includes(' ') && !input.includes('\n') && !input.includes('\r')) {
    return { decoded: input, isBase64: false };
  }

  // Strip all whitespace (including \r, \n, \t, spaces) for standard multiline base64
  const cleaned = input.replace(/\s+/g, '');
  if (!cleaned || cleaned.length < 4) {
    return { decoded: input, isBase64: false };
  }

  // Normalize URL-safe base64 (- and _) to standard (+ and /)
  let normalizedB64 = cleaned.replace(/-/g, '+').replace(/_/g, '/');
  // Pad with '=' if unpadded
  const padLength = (4 - (normalizedB64.length % 4)) % 4;
  normalizedB64 = normalizedB64.padEnd(normalizedB64.length + padLength, '=');

  // Quick base64 alphabet validation
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(normalizedB64)) {
    return { decoded: input, isBase64: false };
  }

  try {
    const binaryString = atob(normalizedB64);
    const bytes = new Uint8Array(binaryString.length);
    for (let i = 0; i < binaryString.length; i++) {
      bytes[i] = binaryString.charCodeAt(i);
    }

    // Guard against known binary file signatures (ZIP, GZIP, PDF, PNG, JPEG)
    if (bytes.length >= 2) {
      if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
        // GZIP compressed payload
        return { decoded: input, isBase64: false };
      }
      if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) {
        // ZIP archive
        return { decoded: input, isBase64: false };
      }
      if (binaryString.startsWith('%PDF')) {
        return { decoded: input, isBase64: false };
      }
      if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
        // PNG image
        return { decoded: input, isBase64: false };
      }
      if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
        // JPEG image
        return { decoded: input, isBase64: false };
      }
    }

    // Try decoding as UTF-8 first
    let decodedText = '';
    try {
      const utf8Decoder = new TextDecoder('utf-8', { fatal: true });
      decodedText = utf8Decoder.decode(bytes);
    } catch {
      // Fallback to Latin-1 (ISO-8859-1) for payloads with umlauts / non-UTF8 text.
      // Guard strictly against random binary data decoded as Latin-1:
      // 1. C0 control characters (\x00-\x08, \x0B, \x0C, \x0E-\x1F)
      if (/[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(binaryString)) {
        return { decoded: input, isBase64: false };
      }
      // 2. C1 control codes (0x80 - 0x9F) which never appear in natural text
      if (/[\x80-\x9F]/.test(binaryString)) {
        return { decoded: input, isBase64: false };
      }
      // 3. Non-ASCII character frequency: natural text with umlauts has mostly ASCII (< 25% non-ASCII)
      const nonAscii = binaryString.match(/[^\x20-\x7E\t\r\n]/g);
      const nonAsciiCount = nonAscii ? nonAscii.length : 0;
      if (nonAsciiCount > binaryString.length * 0.25) {
        return { decoded: input, isBase64: false };
      }

      try {
        const latin1Decoder = new TextDecoder('latin1');
        decodedText = latin1Decoder.decode(bytes);
      } catch {
        return { decoded: input, isBase64: false };
      }
    }

    // Filter out purely binary payloads with excessive non-printable control characters
    // (Allow \t 0x09, \n 0x0A, \r 0x0D)
    const nonPrintable = decodedText.match(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g);
    const nonPrintableCount = nonPrintable ? nonPrintable.length : 0;
    if (nonPrintableCount > decodedText.length * 0.05) {
      return { decoded: input, isBase64: false };
    }

    return { decoded: decodedText, isBase64: true };
  } catch {
    return { decoded: input, isBase64: false };
  }
}

/**
 * Decodes and prettifies any incoming raw payload string or object.
 */
export function decodeAndFormatPayload(rawInput: unknown): FormattedPayloadResult {
  if (rawInput === null || rawInput === undefined) {
    return {
      raw: '',
      decoded: '',
      formatted: '',
      isBase64: false,
      payloadType: 'text',
      formattedChanged: false,
      sizeBytes: 0,
    };
  }

  let rawStr = '';
  if (typeof rawInput === 'object') {
    const obj = rawInput as Record<string, any>;
    if (typeof obj.value === 'string') {
      rawStr = obj.value;
    } else if (obj.d && typeof obj.d === 'object' && typeof obj.d.value === 'string') {
      rawStr = obj.d.value;
    } else if (typeof obj.d === 'string') {
      rawStr = obj.d;
    } else {
      rawStr = JSON.stringify(rawInput, null, 2);
    }
  } else {
    rawStr = String(rawInput);
  }

  const { decoded, isBase64 } = safeBase64Decode(rawStr);

  const prettified = prettifyPayload(decoded);
  const sizeBytes = new TextEncoder().encode(rawStr).length;

  return {
    raw: rawStr,
    decoded,
    formatted: prettified.text,
    isBase64,
    payloadType: prettified.type,
    formattedChanged: prettified.changed || isBase64,
    sizeBytes,
  };
}

/**
 * Decodes SAP CPI DataStore payloads including binary GZIP, ZIP archives, Base64-wrapped
 * GZIP/ZIP blobs, and plain UTF-8/Base64 payloads using native DecompressionStream.
 */
export async function decodeCompressedDataStorePayload(
  rawInput: unknown
): Promise<FormattedPayloadResult> {
  let bytes: Uint8Array | null = null;
  let wasBase64 = false;

  if (rawInput instanceof ArrayBuffer) {
    bytes = new Uint8Array(rawInput);
  } else if (ArrayBuffer.isView(rawInput)) {
    bytes = new Uint8Array(rawInput.buffer, rawInput.byteOffset, rawInput.byteLength);
  } else if (typeof rawInput === 'string') {
    const b64Bytes = tryDecodeBase64ToBytes(rawInput);
    if (b64Bytes && (isGzipBytes(b64Bytes) || isZipBytes(b64Bytes))) {
      bytes = b64Bytes;
      wasBase64 = true;
    }
  }

  if (bytes && isGzipBytes(bytes)) {
    const unpacked = await decompressStreamBytes(bytes, 'gzip');
    const text = new TextDecoder('utf-8', { fatal: false }).decode(unpacked);
    const base = decodeAndFormatPayload(text);
    return {
      ...base,
      isBase64: wasBase64,
      formattedChanged: true,
      sizeBytes: bytes.byteLength,
    };
  }

  if (bytes && isZipBytes(bytes)) {
    const entries = await extractZipEntries(bytes);
    if (entries.length > 0) {
      const archiveFiles: ArchivePayloadFile[] = entries.map((entry) => {
        const pretty = prettifyPayload(entry.text);
        return {
          name: entry.name,
          decoded: entry.text,
          formatted: pretty.text,
        };
      });
      const primary =
        archiveFiles.find((f) => /(?:^|\/)body(?:\.|$)/i.test(f.name)) || archiveFiles[0]!;
      const prettyPrimary = prettifyPayload(primary.decoded);
      return {
        raw: primary.decoded,
        decoded: primary.decoded,
        formatted: primary.formatted,
        isBase64: wasBase64,
        payloadType: prettyPrimary.type,
        formattedChanged: true,
        sizeBytes: bytes.byteLength,
        archiveFiles,
      };
    }
  }

  if (bytes) {
    const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    return decodeAndFormatPayload(text);
  }

  return decodeAndFormatPayload(rawInput);
}

export class DataStoreClient {
  private basePath: string;
  private runtimeVersion: string | null = null;
  private concurrencyLimit: number;
  private activeRequests = 0;
  private queue: Array<() => void> = [];

  constructor(options: DataStoreClientOptions = {}) {
    this.basePath = options.basePath || '';
    if (options.runtimeVersion) {
      this.runtimeVersion = options.runtimeVersion;
    }
    this.concurrencyLimit = Math.max(1, options.concurrencyLimit ?? 2);
  }

  /**
   * Safe base64 decoding helper exposed on the class.
   */
  public static safeBase64Decode = safeBase64Decode;

  /**
   * Safe decoding and formatting helper exposed on the class.
   */
  public static decodeAndFormatPayload = decodeAndFormatPayload;

  /**
   * Version comparison helper exposed on the class.
   */
  public static compareVersions = compareVersions;

  /**
   * Sets or overrides the detected runtime version.
   */
  public setRuntimeVersion(version: string | null): void {
    this.runtimeVersion = version;
  }

  /**
   * Checks whether the current runtime version is at least the target version.
   */
  public async isVersionAtLeast(targetVersion: string): Promise<boolean> {
    const current = await this.getRuntimeVersion();
    return compareVersions(current, targetVersion) >= 0;
  }

  /**
   * Retrieves or automatically detects the SAP CPI runtime version.
   * Caches the result across calls.
   */
  public async getRuntimeVersion(forceRefresh = false): Promise<string> {
    if (!forceRefresh && this.runtimeVersion) {
      return this.runtimeVersion;
    }

    const candidateEndpoints = [
      ...this.buildCandidateUrls('/api/v1/ServiceInfo'),
      ...this.buildCandidateUrls('/api/v1/ComponentVersions'),
      ...this.buildCandidateUrls('/api/v1/'),
    ];

    for (const ep of candidateEndpoints) {
      try {
        const resp = await this.enqueue(() =>
          CpiApiClient.fetch<Record<string, any>>(ep, { timeoutMs: 8000 })
        );
        if (resp && typeof resp === 'object') {
          // Check common version fields: ProductVersion, Version, ComponentVersion
          const ver =
            resp.d?.ProductVersion ||
            resp.ProductVersion ||
            resp.d?.Version ||
            resp.Version ||
            (Array.isArray(resp.d?.results) && resp.d.results[0]?.Version);

          if (typeof ver === 'string' && /\d+\.\d+/.test(ver)) {
            this.runtimeVersion = ver;
            return ver;
          }
        }
      } catch {
        // Try next candidate endpoint
      }
    }

    // Default to modern Cloud Integration runtime (>= 7.52) if unable to probe
    const fallback = '7.52.0';
    this.runtimeVersion = fallback;
    return fallback;
  }

  /**
   * Helper to construct candidate URLs considering tenant basePath and Neo /itspaces/odata mount point.
   */
  public buildCandidateUrls(apiPath: string): string[] {
    const cleanPath = apiPath.startsWith('/') ? apiPath : `/${apiPath}`;
    const base = (this.basePath || '').replace(/\/+$/, '');

    if (!base) {
      return [cleanPath, `/itspaces/odata${cleanPath}`];
    }

    if (base.includes('/itspaces/odata')) {
      return [`${base}${cleanPath}`];
    }

    return [
      `${base}${cleanPath}`,
      `${base}/itspaces/odata${cleanPath}`,
    ];
  }

  private async acquireSlot(): Promise<void> {
    if (this.activeRequests < this.concurrencyLimit) {
      this.activeRequests++;
      return;
    }
    return new Promise<void>((resolve) => {
      this.queue.push(() => {
        this.activeRequests++;
        resolve();
      });
    });
  }

  private releaseSlot(): void {
    this.activeRequests--;
    const next = this.queue.shift();
    if (next) {
      next();
    }
  }

  /**
   * Concurrency throttle: wraps requests to avoid overloading the CPI tenant and triggering HTTP 503.
   */
  private async enqueue<T>(fn: () => Promise<T>): Promise<T> {
    await this.acquireSlot();
    try {
      return await this.executeWithRetry(fn);
    } finally {
      this.releaseSlot();
    }
  }

  /**
   * Executes a request with exponential backoff on HTTP 429 / 503 errors.
   */
  private async executeWithRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
    let attempt = 0;
    while (true) {
      try {
        return await fn();
      } catch (err: any) {
        attempt++;
        const errMsg = String(err?.message || '');
        const isTransient = errMsg.includes('429') || errMsg.includes('503') || errMsg.includes('Failed to fetch');

        if (attempt <= maxRetries && isTransient) {
          const delayMs = Math.pow(2, attempt) * 500;
          logger.warn(`[DataStoreClient] Retrying after ${delayMs}ms due to transient error: ${errMsg}`);
          await new Promise((res) => setTimeout(res, delayMs));
          continue;
        }

        throw err;
      }
    }
  }

  /**
   * Queries Data Store Entries from the SAP CPI OData API.
   */
  public async getDataStoreEntries(
    dataStoreName?: string,
    options: { top?: number; skip?: number } = {}
  ): Promise<DataStoreEntrySummary[]> {
    let queryPath = `/api/v1/DataStoreEntries?$format=json`;
    const params: string[] = [];

    if (dataStoreName) {
      params.push(`$filter=DataStoreName eq '${encodeODataKey(dataStoreName)}'`);
    }
    if (options.top !== undefined) {
      params.push(`$top=${options.top}`);
    }
    if (options.skip !== undefined) {
      params.push(`$skip=${options.skip}`);
    }

    if (params.length > 0) {
      queryPath += '&' + params.join('&');
    }

    const candidateUrls = this.buildCandidateUrls(queryPath);
    let rawResults: any[] = [];
    let lastError: unknown = null;

    for (const url of candidateUrls) {
      try {
        const resp = await this.enqueue(() =>
          CpiApiClient.fetch<{ d?: { results?: any[] } } | any[]>(url)
        );
        if (resp && typeof resp === 'object') {
          if ('d' in resp && resp.d && Array.isArray(resp.d.results)) {
            rawResults = resp.d.results;
            break;
          } else if (Array.isArray(resp)) {
            rawResults = resp;
            break;
          }
        }
      } catch (err) {
        lastError = err;
      }
    }

    if (rawResults.length === 0 && lastError) {
      logger.warn('[DataStoreClient] Failed to fetch DataStore entries:', lastError);
    }

    return rawResults.map((item) => ({
      id: item.Id || item.id || '',
      dataStoreName: item.DataStoreName || item.dataStoreName || dataStoreName || '',
      type: item.Type || item.type,
      messageId: item.MessageId || item.messageId,
      retainUntil: item.RetainUntil || item.retainUntil || null,
      expiresAt: item.ExpiresAt || item.expiresAt || null,
      createdAt: item.CreatedAt || item.createdAt || null,
      ...item,
    }));
  }

  /**
   * Fetches the payload of a specific Data Store entry via /$value,
   * automatically handling base64 decoding and safe formatting.
   */
  public async getDataStorePayload(dataStoreName: string, id: string): Promise<PayloadResult> {
    const dsKey = encodeODataKey(dataStoreName);
    const idKey = encodeODataKey(id);
    const path = `/api/v1/DataStoreEntries(DataStoreName='${dsKey}',Id='${idKey}')/$value`;
    const candidateEndpoints = this.buildCandidateUrls(path);

    let rawPayload: unknown = '';
    let fetched = false;
    let lastError: unknown = null;

    for (const url of candidateEndpoints) {
      try {
        const resp = await this.enqueue(() =>
          CpiApiClient.fetch<ArrayBuffer | string>(url, {
            headers: { Accept: '*/*' },
            responseType: 'arrayBuffer',
          })
        );
        rawPayload = resp;
        fetched = true;
        break;
      } catch (err) {
        lastError = err;
      }
    }

    if (!fetched && lastError) {
      throw lastError;
    }

    const formatted = await decodeCompressedDataStorePayload(rawPayload);

    return {
      ...formatted,
      source: 'DataStore',
      identifier: `${dataStoreName}/${id}`,
      timestamp: Date.now(),
    };
  }

  /**
   * Deletes a Data Store entry from SAP CPI.
   */
  public async deleteDataStoreEntry(dataStoreName: string, id: string): Promise<boolean> {
    const dsKey = encodeODataKey(dataStoreName);
    const idKey = encodeODataKey(id);
    const path = `/api/v1/DataStoreEntries(DataStoreName='${dsKey}',Id='${idKey}')`;
    const candidateEndpoints = this.buildCandidateUrls(path);

    let lastError: unknown = null;

    for (const url of candidateEndpoints) {
      try {
        await this.enqueue(() =>
          CpiApiClient.fetch(url, { method: 'DELETE', useCsrf: true })
        );
        return true;
      } catch (err) {
        lastError = err;
      }
    }

    if (lastError) throw lastError;
    return false;
  }

  /**
   * Lists available JMS queues on the tenant.
   */
  public async getJmsQueues(): Promise<JmsQueueSummary[]> {
    const candidateEndpoints = [
      ...this.buildCandidateUrls('/api/v1/JmsQueues?$format=json'),
      ...this.buildCandidateUrls('/api/v1/MessageQueues?$format=json'),
    ];

    let rawList: any[] = [];
    let lastError: unknown = null;

    for (const url of candidateEndpoints) {
      try {
        const resp = await this.enqueue(() =>
          CpiApiClient.fetch<{ d?: { results?: any[] } } | any[]>(url)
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
      }
    }

    if (rawList.length === 0 && lastError) {
      logger.warn('[DataStoreClient] Failed to fetch JMS Queues:', lastError);
    }

    return rawList.map((item) => ({
      queueName: item.QueueName || item.queueName || item.Name || '',
      messageCount: item.MessageCount ?? item.messageCount ?? 0,
      capacity: item.Capacity ?? item.capacity,
      status: item.Status ?? item.status,
      ...item,
    }));
  }

  /**
   * Lists messages in a specific JMS queue (version-aware).
   */
  public async getQueueMessages(queueName: string, top = 50): Promise<JmsMessageSummary[]> {
    const isModern = await this.isVersionAtLeast('7.52');
    const qKey = encodeODataKey(queueName);

    const endpoints: string[] = isModern
      ? [
          ...this.buildCandidateUrls(`/api/v1/MessagingMessages?$filter=queueName eq '${qKey}'&$format=json&$top=${top}`),
          ...this.buildCandidateUrls(`/api/v1/QueueMessages?$filter=QueueName eq '${qKey}'&$format=json&$top=${top}`),
        ]
      : [
          ...this.buildCandidateUrls(`/api/v1/QueueMessages?$filter=QueueName eq '${qKey}'&$format=json&$top=${top}`),
          ...this.buildCandidateUrls(`/api/v1/MessagingMessages?$filter=queueName eq '${qKey}'&$format=json&$top=${top}`),
        ];

    let rawResults: any[] = [];
    let lastError: unknown = null;

    for (const url of endpoints) {
      try {
        const resp = await this.enqueue(() =>
          CpiApiClient.fetch<{ d?: { results?: any[] } } | any[]>(url)
        );
        if (resp && typeof resp === 'object') {
          if ('d' in resp && resp.d && Array.isArray(resp.d.results)) {
            rawResults = resp.d.results;
            break;
          } else if (Array.isArray(resp)) {
            rawResults = resp;
            break;
          }
        }
      } catch (err) {
        lastError = err;
      }
    }

    if (rawResults.length === 0 && lastError) {
      logger.warn('[DataStoreClient] Failed to fetch Queue Messages:', lastError);
    }

    return rawResults.map((item) => ({
      messageId: item.jmsMessageId || item.MessageId || item.Id || '',
      queueName: item.queueName || item.QueueName || queueName,
      timestamp: item.timestamp || item.CreatedAt || null,
      size: item.size || item.Size,
      ...item,
    }));
  }

  /**
   * Version-aware JMS payload retriever.
   * If runtime version >= 7.52: uses MessagingMessages(jmsMessageId=...,queueName=...)/$value
   * If runtime version < 7.52:  uses QueueMessages(MessageId=...,QueueName=...)/$value
   */
  public async getJmsMessagePayload(queueName: string, messageId: string): Promise<PayloadResult> {
    const isModern = await this.isVersionAtLeast('7.52');
    const qKey = encodeODataKey(queueName);
    const msgKey = encodeODataKey(messageId);

    // Build ordered endpoints according to detected runtime version with automatic fallback
    const modernPath = `/api/v1/MessagingMessages(jmsMessageId='${msgKey}',queueName='${qKey}')/$value`;
    const legacyPath = `/api/v1/QueueMessages(MessageId='${msgKey}',QueueName='${qKey}')/$value`;

    const candidateUrls = isModern
      ? [...this.buildCandidateUrls(modernPath), ...this.buildCandidateUrls(legacyPath)]
      : [...this.buildCandidateUrls(legacyPath), ...this.buildCandidateUrls(modernPath)];

    let rawPayload = '';
    let fetched = false;
    let lastError: unknown = null;

    for (const url of candidateUrls) {
      try {
        const resp = await this.enqueue(() =>
          CpiApiClient.fetch<string>(url, { headers: { Accept: '*/*' } })
        );
        rawPayload = typeof resp === 'string' ? resp : JSON.stringify(resp);
        fetched = true;
        break;
      } catch (err) {
        lastError = err;
      }
    }

    if (!fetched && lastError) {
      throw lastError;
    }

    const formatted = decodeAndFormatPayload(rawPayload);

    return {
      ...formatted,
      source: 'JMS',
      identifier: `${queueName}/${messageId}`,
      timestamp: Date.now(),
    };
  }
}

/**
 * Shared singleton instance for in-extension usage.
 */
export const dataStoreClient = new DataStoreClient();
