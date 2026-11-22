// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  DataStoreClient,
  encodeODataKey,
  compareVersions,
  safeBase64Decode,
  decodeAndFormatPayload,
} from '../src/services/dataStoreClient';
import { CpiApiClient } from '../src/content/cpi/api';

describe('DataStoreClient', () => {
  let client: DataStoreClient;

  beforeEach(() => {
    vi.restoreAllMocks();
    client = new DataStoreClient({ runtimeVersion: '7.52.0' });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('Static Helpers & Encoding', () => {
    it('encodeODataKey escapes single quotes and URI encodes properly', () => {
      expect(encodeODataKey('')).toBe('');
      expect(encodeODataKey(null)).toBe('');
      expect(encodeODataKey(undefined)).toBe('');
      expect(encodeODataKey(12345 as any)).toBe('12345');
      expect(encodeODataKey('SimpleKey')).toBe('SimpleKey');
      expect(encodeODataKey("Order's_Store")).toBe("Order''s_Store");
      expect(encodeODataKey('Store Name with Spaces & Quotes\'s')).toBe(
        'Store%20Name%20with%20Spaces%20%26%20Quotes\'\'s'
      );
    });

    it('compareVersions accurately compares semver strings', () => {
      expect(compareVersions('7.52.0', '7.52')).toBe(0);
      expect(compareVersions('7.52', '7.52.0')).toBe(0);
      expect(compareVersions('7.53.1', '7.52.0')).toBe(1);
      expect(compareVersions('7.51.9', '7.52.0')).toBe(-1);
      expect(compareVersions('8.41.0', '7.52')).toBe(1);
      expect(compareVersions('7.52.1', '7.52.0')).toBe(1);
      expect(compareVersions('', '7.52')).toBe(-1);
      expect(compareVersions('invalid', '7.52')).toBe(-1);
    });

    it('safeBase64Decode decodes valid base64 strings and detects non-base64', () => {
      // Plain text
      expect(safeBase64Decode('Hello World').isBase64).toBe(false);

      // Base64 encoded UTF-8 text
      const original = '<root><user name="John">Test</user></root>';
      const b64 = btoa(original);
      const res = safeBase64Decode(b64);
      expect(res.isBase64).toBe(true);
      expect(res.decoded).toBe(original);

      // Null, short or malformed string
      expect(safeBase64Decode(null as any).isBase64).toBe(false);
      expect(safeBase64Decode('abc').isBase64).toBe(false);
      expect(safeBase64Decode('???not-base64???').isBase64).toBe(false);
    });

    it('safeBase64Decode handles multiline and MIME formatted base64 with newlines', () => {
      const xml = '<response><status>OK</status><id>123456789</id><details>Very long message data</details></response>';
      const b64 = btoa(xml);
      // Insert \r\n line wraps like Java Base64.getMimeEncoder()
      const multilineB64 = b64.substring(0, 20) + '\r\n' + b64.substring(20, 40) + '\n  ' + b64.substring(40);

      const res = safeBase64Decode(multilineB64);
      expect(res.isBase64).toBe(true);
      expect(res.decoded).toBe(xml);
    });

    it('safeBase64Decode handles URL-safe base64 characters (- and _) and unpadded strings', () => {
      const original = '{"sub":"12345","name":"Test User"}';
      const b64Standard = btoa(original);
      const b64UrlSafe = b64Standard.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

      const res = safeBase64Decode(b64UrlSafe);
      expect(res.isBase64).toBe(true);
      expect(res.decoded).toBe(original);
    });

    it('safeBase64Decode supports ISO-8859-1 payloads with German umlauts', () => {
      // "München" in ISO-8859-1: [77, 252, 110, 99, 104, 101, 110]
      const latin1B64 = btoa(String.fromCharCode(77, 252, 110, 99, 104, 101, 110));
      const res = safeBase64Decode(latin1B64);
      expect(res.isBase64).toBe(true);
      expect(res.decoded).toBe('München');
    });

    it('safeBase64Decode rejects binary zip archives, gzip, and pdf streams', () => {
      // ZIP magic bytes PK\x03\x04
      const zipB64 = btoa(String.fromCharCode(0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00));
      expect(safeBase64Decode(zipB64).isBase64).toBe(false);

      // GZIP magic bytes \x1f\x8b
      const gzipB64 = btoa(String.fromCharCode(0x1f, 0x8b, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00));
      expect(safeBase64Decode(gzipB64).isBase64).toBe(false);

      // PDF stream
      const pdfB64 = btoa('%PDF-1.4 binary content here');
      expect(safeBase64Decode(pdfB64).isBase64).toBe(false);
    });

    it('decodeAndFormatPayload unboxes wrapped OData object payloads', () => {
      const xml = '<catalog><book id="1"><title>SAP CPI</title></book></catalog>';
      const b64 = btoa(xml);

      // OData v2 wrapper { d: { value: "..." } }
      const resWrapped = decodeAndFormatPayload({ d: { value: b64 } });
      expect(resWrapped.isBase64).toBe(true);
      expect(resWrapped.payloadType).toBe('xml');
      expect(resWrapped.decoded).toContain('<catalog>');
      expect(resWrapped.formatted).toContain('<title>SAP CPI</title>');

      // Wrapper { value: "..." }
      const resDirect = decodeAndFormatPayload({ value: b64 });
      expect(resDirect.isBase64).toBe(true);
      expect(resDirect.payloadType).toBe('xml');
    });

    it('decodeAndFormatPayload handles XML, JSON, and base64 payloads', () => {
      // Empty input
      const empty = decodeAndFormatPayload(null);
      expect(empty.raw).toBe('');
      expect(empty.payloadType).toBe('text');

      // Raw XML
      const rawXml = '<order id="1"><item>Widget</item></order>';
      const xmlRes = decodeAndFormatPayload(rawXml);
      expect(xmlRes.payloadType).toBe('xml');
      expect(xmlRes.isBase64).toBe(false);
      expect(xmlRes.formatted).toContain('<item>Widget</item>');

      // Base64 XML
      const b64Xml = btoa('<note><to>Tove</to></note>');
      const b64XmlRes = decodeAndFormatPayload(b64Xml);
      expect(b64XmlRes.isBase64).toBe(true);
      expect(b64XmlRes.payloadType).toBe('xml');
      expect(b64XmlRes.decoded).toContain('<note>');
      expect(b64XmlRes.formatted).toContain('<to>Tove</to>');

      // Base64 JSON
      const jsonStr = JSON.stringify({ message: 'Success', status: 200 });
      const b64Json = btoa(jsonStr);
      const jsonRes = decodeAndFormatPayload(b64Json);
      expect(jsonRes.isBase64).toBe(true);
      expect(jsonRes.payloadType).toBe('json');
      expect(jsonRes.decoded).toContain('"message":"Success"');
      expect(jsonRes.formatted).toContain('"message": "Success"');
      expect(jsonRes.formatted).toContain('"status": 200');

      // Object input
      const objRes = decodeAndFormatPayload({ status: 'ok' });
      expect(objRes.payloadType).toBe('json');
      expect(objRes.formatted).toContain('"status": "ok"');
    });
  });

  describe('Runtime Version Handling', () => {
    it('allows manual override of runtime version', async () => {
      client.setRuntimeVersion('7.50.0');
      expect(await client.getRuntimeVersion()).toBe('7.50.0');
      expect(await client.isVersionAtLeast('7.52')).toBe(false);

      client.setRuntimeVersion('8.41.0');
      expect(await client.isVersionAtLeast('7.52')).toBe(true);
    });

    it('probes CPI endpoints to discover runtime version when not configured', async () => {
      const probeClient = new DataStoreClient();
      vi.spyOn(CpiApiClient, 'fetch').mockResolvedValueOnce({
        d: { ProductVersion: '7.54.2' },
      });

      const ver = await probeClient.getRuntimeVersion();
      expect(ver).toBe('7.54.2');
      expect(await probeClient.isVersionAtLeast('7.52')).toBe(true);
    });

    it('falls back to 7.52.0 if version detection probe fails', async () => {
      const probeClient = new DataStoreClient();
      vi.spyOn(CpiApiClient, 'fetch').mockRejectedValue(new Error('Network probe error'));

      const ver = await probeClient.getRuntimeVersion();
      expect(ver).toBe('7.52.0');
    });
  });

  describe('Data Store Operations', () => {
    it('fetches and parses DataStore entries with filtering and paging', async () => {
      const mockEntries = [
        {
          Id: 'Entry_001',
          DataStoreName: 'Orders_Store',
          Type: 'User',
          MessageId: 'MSG-999',
          RetainUntil: '/Date(1764115200000)/',
        },
      ];

      const fetchSpy = vi.spyOn(CpiApiClient, 'fetch').mockResolvedValueOnce({
        d: { results: mockEntries },
      });

      const results = await client.getDataStoreEntries('Orders_Store', { top: 10, skip: 5 });
      expect(results.length).toBe(1);
      expect(results[0]?.id).toBe('Entry_001');
      expect(results[0]?.dataStoreName).toBe('Orders_Store');
      expect(results[0]?.messageId).toBe('MSG-999');

      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining("/api/v1/DataStoreEntries?$format=json&$filter=DataStoreName eq 'Orders_Store'&$top=10&$skip=5")
      );
    });

    it('fetches DataStore payload via /$value and formats content', async () => {
      const rawXml = '<purchaseOrder><id>PO-12345</id><amount>99.99</amount></purchaseOrder>';
      const b64 = btoa(rawXml);

      const fetchSpy = vi.spyOn(CpiApiClient, 'fetch').mockResolvedValueOnce(b64);

      const result = await client.getDataStorePayload('Orders_Store', 'Entry_001');
      expect(fetchSpy).toHaveBeenCalledWith(
        "/api/v1/DataStoreEntries(DataStoreName='Orders_Store',Id='Entry_001')/$value",
        expect.objectContaining({ headers: { Accept: '*/*' } })
      );

      expect(result.source).toBe('DataStore');
      expect(result.identifier).toBe('Orders_Store/Entry_001');
      expect(result.isBase64).toBe(true);
      expect(result.payloadType).toBe('xml');
      expect(result.decoded).toContain('<purchaseOrder>');
      expect(result.formatted).toContain('<amount>99.99</amount>');
      expect(result.sizeBytes).toBeGreaterThan(0);
    });

    it('escapes single quotes in DataStore payload request', async () => {
      const fetchSpy = vi.spyOn(CpiApiClient, 'fetch').mockResolvedValueOnce('OK');

      await client.getDataStorePayload("O'Reilly_Store", "Item'1");
      expect(fetchSpy).toHaveBeenCalledWith(
        "/api/v1/DataStoreEntries(DataStoreName='O''Reilly_Store',Id='Item''1')/$value",
        expect.anything()
      );
    });

    it('deletes DataStore entry with CSRF token', async () => {
      const fetchSpy = vi.spyOn(CpiApiClient, 'fetch').mockResolvedValueOnce('');

      const deleted = await client.deleteDataStoreEntry('Orders_Store', 'Entry_001');
      expect(deleted).toBe(true);
      expect(fetchSpy).toHaveBeenCalledWith(
        "/api/v1/DataStoreEntries(DataStoreName='Orders_Store',Id='Entry_001')",
        { method: 'DELETE', useCsrf: true }
      );
    });
  });

  describe('Version-Aware JMS Operations', () => {
    it('uses MessagingMessages for runtime >= 7.52 when fetching payload', async () => {
      client.setRuntimeVersion('7.52.0');
      const fetchSpy = vi.spyOn(CpiApiClient, 'fetch').mockResolvedValueOnce('{"jmsPayload": true}');

      const result = await client.getJmsMessagePayload('InboundQueue', 'MSG-777');
      expect(fetchSpy).toHaveBeenCalledWith(
        "/api/v1/MessagingMessages(jmsMessageId='MSG-777',queueName='InboundQueue')/$value",
        expect.anything()
      );
      expect(result.source).toBe('JMS');
      expect(result.identifier).toBe('InboundQueue/MSG-777');
      expect(result.payloadType).toBe('json');
    });

    it('uses QueueMessages for runtime < 7.52 when fetching payload', async () => {
      client.setRuntimeVersion('7.51.0');
      const fetchSpy = vi.spyOn(CpiApiClient, 'fetch').mockResolvedValueOnce('<jmsXml/>');

      const result = await client.getJmsMessagePayload('InboundQueue', 'MSG-777');
      expect(fetchSpy).toHaveBeenCalledWith(
        "/api/v1/QueueMessages(MessageId='MSG-777',QueueName='InboundQueue')/$value",
        expect.anything()
      );
      expect(result.source).toBe('JMS');
      expect(result.payloadType).toBe('xml');
    });

    it('falls back to alternative endpoint if modern MessagingMessages fails', async () => {
      client.setRuntimeVersion('7.52.0');
      const fetchSpy = vi.spyOn(CpiApiClient, 'fetch')
        .mockRejectedValueOnce(new Error('HTTP 404 Not Found'))
        .mockResolvedValueOnce('Fallback Payload');

      const result = await client.getJmsMessagePayload('InboundQueue', 'MSG-777');
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(result.decoded).toBe('Fallback Payload');
    });

    it('queries JMS queues and maps properties', async () => {
      vi.spyOn(CpiApiClient, 'fetch').mockResolvedValueOnce({
        d: {
          results: [
            { QueueName: 'Queue_A', MessageCount: 42, Capacity: 1000, Status: 'ACTIVE' },
          ],
        },
      });

      const queues = await client.getJmsQueues();
      expect(queues.length).toBe(1);
      expect(queues[0]?.queueName).toBe('Queue_A');
      expect(queues[0]?.messageCount).toBe(42);
      expect(queues[0]?.capacity).toBe(1000);
      expect(queues[0]?.status).toBe('ACTIVE');
    });

    it('queries JMS queue messages with version routing', async () => {
      client.setRuntimeVersion('7.52.0');
      const fetchSpy = vi.spyOn(CpiApiClient, 'fetch').mockResolvedValueOnce({
        d: {
          results: [
            { jmsMessageId: 'ID-001', queueName: 'Queue_A', timestamp: '2026-11-23T01:00:00Z', size: 1024 },
          ],
        },
      });

      const messages = await client.getQueueMessages('Queue_A', 25);
      expect(messages.length).toBe(1);
      expect(messages[0]?.messageId).toBe('ID-001');
      expect(messages[0]?.queueName).toBe('Queue_A');
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining("/api/v1/MessagingMessages?$filter=queueName eq 'Queue_A'&$format=json&$top=25")
      );
    });
  });

  describe('Resilience, Limiter & Error Handling', () => {
    it('retries with exponential backoff on HTTP 503 error', async () => {
      const fetchSpy = vi.spyOn(CpiApiClient, 'fetch')
        .mockRejectedValueOnce(new Error('HTTP 503 Service Unavailable'))
        .mockResolvedValueOnce('Recovered payload');

      const res = await client.getDataStorePayload('Store_1', 'ID_1');
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(res.decoded).toBe('Recovered payload');
    });

    it('propagates error when all retry attempts fail', async () => {
      vi.spyOn(CpiApiClient, 'fetch').mockRejectedValue(new Error('HTTP 500 Internal Server Error'));

      await expect(client.getDataStorePayload('Store_1', 'ID_1')).rejects.toThrow(
        'HTTP 500 Internal Server Error'
      );
    });

    it('enforces concurrency limit', async () => {
      const throttledClient = new DataStoreClient({ concurrencyLimit: 1 });
      let running = 0;
      let maxRunning = 0;

      vi.spyOn(CpiApiClient, 'fetch').mockImplementation(async () => {
        running++;
        maxRunning = Math.max(maxRunning, running);
        await new Promise((r) => setTimeout(r, 20));
        running--;
        return 'OK';
      });

      await Promise.all([
        throttledClient.getDataStorePayload('S1', '1'),
        throttledClient.getDataStorePayload('S2', '2'),
        throttledClient.getDataStorePayload('S3', '3'),
      ]);

      expect(maxRunning).toBe(1);
    });

    it('buildCandidateUrls constructs correct candidate paths with and without basePath', () => {
      // Empty basePath
      const defaultClient = new DataStoreClient();
      expect(defaultClient.buildCandidateUrls('/api/v1/ServiceInfo')).toEqual([
        '/api/v1/ServiceInfo',
        '/itspaces/odata/api/v1/ServiceInfo',
      ]);

      // Host basePath with trailing slash
      const tenantClient = new DataStoreClient({ basePath: 'https://tenant.cpi.ondemand.com/' });
      expect(tenantClient.buildCandidateUrls('/api/v1/DataStoreEntries')).toEqual([
        'https://tenant.cpi.ondemand.com/api/v1/DataStoreEntries',
        'https://tenant.cpi.ondemand.com/itspaces/odata/api/v1/DataStoreEntries',
      ]);

      // Neo basePath already having /itspaces/odata
      const neoClient = new DataStoreClient({ basePath: 'https://tenant.cpi.ondemand.com/itspaces/odata' });
      expect(neoClient.buildCandidateUrls('/api/v1/JmsQueues')).toEqual([
        'https://tenant.cpi.ondemand.com/itspaces/odata/api/v1/JmsQueues',
      ]);
    });

    it('correctly uses tenant basePath for DataStore and JMS queries without path corruption', async () => {
      const tenantClient = new DataStoreClient({
        basePath: 'https://tenant.it-cpi001.cfapps.eu10.hana.ondemand.com',
        runtimeVersion: '7.52.0',
      });

      const fetchSpy = vi.spyOn(CpiApiClient, 'fetch').mockResolvedValueOnce({
        d: { results: [] },
      });

      await tenantClient.getDataStoreEntries('Test_Store');
      expect(fetchSpy).toHaveBeenCalledWith(
        'https://tenant.it-cpi001.cfapps.eu10.hana.ondemand.com/api/v1/DataStoreEntries?$format=json&$filter=DataStoreName eq \'Test_Store\''
      );
    });

    it('semaphore prevents concurrency overrun during microtask execution', async () => {
      const clientLimit2 = new DataStoreClient({ concurrencyLimit: 2 });
      let currentConcurrency = 0;
      let peakConcurrency = 0;

      vi.spyOn(CpiApiClient, 'fetch').mockImplementation(async () => {
        currentConcurrency++;
        peakConcurrency = Math.max(peakConcurrency, currentConcurrency);
        // Vary delay to test interleaving
        await new Promise((r) => setTimeout(r, 10 + Math.random() * 15));
        currentConcurrency--;
        return 'OK';
      });

      const tasks = Array.from({ length: 8 }, (_, i) =>
        clientLimit2.getDataStorePayload(`Store_${i}`, `ID_${i}`)
      );

      await Promise.all(tasks);
      expect(peakConcurrency).toBeLessThanOrEqual(2);
    });
  });
});
