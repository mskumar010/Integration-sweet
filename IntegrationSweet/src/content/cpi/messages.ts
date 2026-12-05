/**
 * SAP CPI Message Processing Logs (MPL), Trace Runs, Attachments, and Persist Store Client.
 * Aligned with CPI-Helper OData contracts:
 * - Supports urlExtension (/itspaces/) and runtimePathExtension (location/<id>/)
 * - Rolling LogStart cursor to avoid stuck RETRY messages blocking recent list
 * - Correct Run selection (COMPLETED / ESCALATED vs active retry)
 * - Paginated RunSteps ($inlinecount=allpages, $top/$skip up to 5000, StepStop filter)
 * - 1.05h trace expiry check before fetching step trace payloads
 */

import { CpiApiClient, encodeODataKey, parseODataTimestampMs } from './api';
import { logger } from '../../common/logger';
import { storageGet } from '../../platform/chromeAdapter';

export interface CpiMessageItem {
  messageGuid: string;
  status: 'COMPLETED' | 'FAILED' | 'RETRY' | 'PROCESSING' | 'ESCALATED' | string;
  logStart: string;
  logEnd: string;
  dateStr: string;
  timeStr: string;
  rawTimestamp: number;
  logLevel: string;
  flowName: string;
  alternateWebLink?: string;
  runId?: string;
}

export interface CpiTraceRunStep {
  StepId: string;
  ModelStepId: string;
  StepStart?: string;
  StepStop?: string;
  ChildCount?: number;
  BranchId?: string;
  RunId?: string;
  Error?: boolean | string;
}

export interface CpiKeyValueItem {
  Name: string;
  Value: string;
}

export interface CpiRunStepTrace {
  traceId: string;
  body: string;
  headers: CpiKeyValueItem[];
  properties: CpiKeyValueItem[];
}

export interface CpiMessageDetails {
  messageGuid: string;
  correlationId?: string;
  applicationMessageId?: string;
  sender?: string;
  receiver?: string;
  status: string;
  customStatus?: string;
  logLevel: string;
  logStartMs: number | null;
  logEndMs: number | null;
  integrationFlowName?: string;
  transactionId?: string;
  artifact?: {
    id?: string;
    name?: string;
    type?: string;
    packageId?: string;
    packageName?: string;
  };
  customHeaders: CpiKeyValueItem[];
  errors: string[];
}

export interface CpiAttachmentSummary {
  Id: string;
  Name: string;
  ContentType?: string;
}

export interface CpiPersistEntrySummary {
  Id: string;
  MessageStoreId: string;
}

export interface CpiQueryContext {
  urlExtension?: string;
  runtimePathExtension?: string;
  signal?: AbortSignal;
}

interface ODataResponse<T> {
  d: {
    results: T[];
    __count?: string;
  };
}

const RUN_STEPS_FIRST_PAGE = 300;
const RUN_STEPS_PAGE_SIZE = 1000;
const RUN_STEPS_MAX = 5000;

export function buildODataBase(ctx: CpiQueryContext = {}): string {
  const urlExt = ctx.urlExtension ? `${ctx.urlExtension.replace(/^\/+|\/+$/g, '')}/` : '';
  const rtExt = ctx.runtimePathExtension ? `${ctx.runtimePathExtension.replace(/^\/+|\/+$/g, '')}/` : '';
  return `/${urlExt}${rtExt}odata/api/v1`;
}

export function getDefaultLogStartIso(monthsBack = 1): string {
  const d = new Date();
  d.setMonth(d.getMonth() - monthsBack);
  return d.toISOString().substring(0, 19);
}

export async function fetchRecentMessages(
  flowId: string,
  urlExtension = '',
  top = 20,
  runtimePathExtension = '',
  logStartAfter?: string
): Promise<CpiMessageItem[]> {
  if (!flowId) return [];

  const base = buildODataBase({ urlExtension, runtimePathExtension });
  const encodedFlow = encodeODataKey(flowId);
  const filterParts = [`IntegrationFlowName eq '${encodedFlow}'`, `Status ne 'DISCARDED'`];
  if (logStartAfter) {
    filterParts.push(`LogStart gt datetime'${logStartAfter}'`);
  }

  const url = `${base}/MessageProcessingLogs?$filter=${filterParts.join(
    ' and '
  )}&$top=${top}&$format=json&$orderby=LogEnd desc&$select=Status,LogEnd,LogStart,MessageGuid,LogLevel,AlternateWebLink,IntegrationFlowName`;

  try {
    const data = await CpiApiClient.fetch<ODataResponse<Record<string, unknown>>>(url, { urlExtension });
    const results = data?.d?.results || [];

    return results.map((item) => {
      const rawStart = String(item['LogStart'] || '');
      const rawEnd = String(item['LogEnd'] || '');
      const { dateStr, timeStr, timestamp } = parseODataDateTime(rawEnd || rawStart);

      return {
        messageGuid: String(item['MessageGuid'] || ''),
        status: String(item['Status'] || 'UNKNOWN'),
        logStart: rawStart ? parseODataDateTime(rawStart).timeStr : timeStr,
        logEnd: timeStr,
        dateStr,
        timeStr,
        rawTimestamp: timestamp,
        logLevel: String(item['LogLevel'] || 'INFO'),
        flowName: String(item['IntegrationFlowName'] || flowId),
        alternateWebLink: item['AlternateWebLink'] ? String(item['AlternateWebLink']) : undefined,
      };
    });
  } catch (err) {
    logger.warn('[fetchRecentMessages] Error loading messages:', err);
    return [];
  }
}

export async function fetchMessagesFiltered(params: {
  flowId?: string;
  status?: string;
  top?: number;
  startIso?: string;
  endIso?: string;
  logStartAfter?: string;
  ctx?: CpiQueryContext;
}): Promise<CpiMessageItem[]> {
  const { flowId, status, top = 40, startIso, endIso, logStartAfter, ctx = {} } = params;
  const base = buildODataBase(ctx);
  const filters = [`Status ne 'DISCARDED'`];
  if (flowId) {
    filters.push(`IntegrationFlowName eq '${encodeODataKey(flowId)}'`);
  }
  if (status && status !== 'all') {
    filters.push(`Status eq '${encodeODataKey(status)}'`);
  }
  if (startIso && endIso) {
    filters.push(`LogStart ge datetime'${startIso}' and LogStart le datetime'${endIso}'`);
  } else if (logStartAfter) {
    filters.push(`LogStart gt datetime'${logStartAfter}'`);
  }

  const url = `${base}/MessageProcessingLogs?$filter=${filters.join(
    ' and '
  )}&$top=${top}&$format=json&$orderby=LogEnd desc`;
  const data = await CpiApiClient.fetch<ODataResponse<Record<string, unknown>>>(url, {
    urlExtension: ctx.urlExtension,
    signal: ctx.signal,
  });
  const results = data?.d?.results || [];
  return results.map((item) => {
    const rawStart = String(item['LogStart'] || '');
    const rawEnd = String(item['LogEnd'] || '');
    const { dateStr, timeStr, timestamp } = parseODataDateTime(rawEnd || rawStart);
    return {
      messageGuid: String(item['MessageGuid'] || ''),
      status: String(item['Status'] || 'UNKNOWN'),
      logStart: rawStart ? parseODataDateTime(rawStart).timeStr : timeStr,
      logEnd: timeStr,
      dateStr,
      timeStr,
      rawTimestamp: timestamp,
      logLevel: String(item['LogLevel'] || 'INFO'),
      flowName: String(item['IntegrationFlowName'] || flowId || ''),
      alternateWebLink: item['AlternateWebLink'] ? String(item['AlternateWebLink']) : undefined,
    };
  });
}

/**
 * Checks whether a message's TRACE level is active and not past SAP CPI's ~1 hour retention window.
 */
export async function checkMessageTraceAvailability(
  messageGuid: string,
  ctx: CpiQueryContext = {}
): Promise<{ available: boolean; reason?: 'NOT_TRACE' | 'EXPIRED'; logLevel?: string }> {
  const base = buildODataBase(ctx);
  const url = `${base}/MessageProcessingLogs('${encodeODataKey(messageGuid)}')?$format=json`;
  const resp = await CpiApiClient.fetch<{ d?: Record<string, unknown> }>(url, {
    urlExtension: ctx.urlExtension,
    signal: ctx.signal,
  });
  const d = resp?.d;
  if (!d) return { available: true };

  const logLevel = String(d['LogLevel'] || '');
  if (logLevel !== 'TRACE') {
    return { available: false, reason: 'NOT_TRACE', logLevel };
  }
  const logEndMs = parseODataTimestampMs(d['LogEnd'] as string | undefined);
  if (logEndMs !== null && logEndMs + 1.05 * 60 * 60000 < Date.now()) {
    return { available: false, reason: 'EXPIRED', logLevel };
  }
  return { available: true, logLevel };
}

/**
 * Retrieves the RunId for a given MessageGuid.
 * Follows CPI-Helper convention: if multiple runs and OverallState is neither COMPLETED nor ESCALATED, use results[1].
 */
export async function fetchMessageRunId(
  messageGuid: string,
  urlExtension = '',
  runtimePathExtension = ''
): Promise<string | null> {
  if (!messageGuid) return null;
  const base = buildODataBase({ urlExtension, runtimePathExtension });
  const url = `${base}/MessageProcessingLogs('${encodeODataKey(messageGuid)}')/Runs?$inlinecount=allpages&$format=json&$top=200`;

  try {
    const data = await CpiApiClient.fetch<ODataResponse<{ Id: string; OverallState: string }>>(url, {
      urlExtension,
    });
    const results = data?.d?.results || [];
    if (results.length === 0) return null;

    const first = results[0];
    if (
      results.length > 1 &&
      first &&
      first.OverallState !== 'COMPLETED' &&
      first.OverallState !== 'ESCALATED' &&
      results[1]
    ) {
      return results[1].Id;
    }
    return first?.Id || null;
  } catch (err) {
    logger.warn(`[fetchMessageRunId] Error loading runs for [${messageGuid}]:`, err);
    return null;
  }
}

/**
 * Retrieves executed run steps (first page, compatible with existing callers).
 */
export async function fetchRunSteps(
  runId: string,
  urlExtension = '',
  runtimePathExtension = ''
): Promise<CpiTraceRunStep[]> {
  if (!runId) return [];
  const base = buildODataBase({ urlExtension, runtimePathExtension });
  const url = `${base}/MessageProcessingLogRuns('${encodeODataKey(runId)}')/RunSteps?$inlinecount=allpages&$format=json&$top=${RUN_STEPS_FIRST_PAGE}`;

  try {
    const data = await CpiApiClient.fetch<ODataResponse<CpiTraceRunStep>>(url, { urlExtension });
    return data?.d?.results || [];
  } catch (err) {
    logger.warn(`[fetchRunSteps] Error loading run steps for [${runId}]:`, err);
    return [];
  }
}

export async function getRunStepsFirstPageSize(flowId?: string): Promise<number> {
  let size = NaN;
  try {
    const localData = await storageGet<Record<string, unknown>>('local', [
      'cpi_top_mode',
      ...(flowId ? [`traceModifer_${flowId}`, `traceModifer_${flowId} `] : []),
    ]);
    size = parseInt(String(localData['cpi_top_mode'] ?? ''), 10);

    const syncData = await storageGet<Record<string, unknown>>('sync', ['traceModifer---isActive']);
    if (syncData['traceModifer---isActive'] === true && flowId) {
      const flowSize = parseInt(
        String(localData[`traceModifer_${flowId}`] ?? localData[`traceModifer_${flowId} `] ?? ''),
        10
      );
      if (flowSize > 0) size = flowSize;
    }
  } catch {
    // Fallback to default page size
  }

  if (!Number.isFinite(size) || size < 0) return RUN_STEPS_FIRST_PAGE;
  return size === 0 ? RUN_STEPS_PAGE_SIZE : Math.min(size, RUN_STEPS_MAX);
}

/**
 * Paginated RunSteps loader matching CPI Helper:
 * Returns first page immediately and loads remaining pages in background via callbacks.
 */
export async function fetchRunStepsPaginated(
  runId: string,
  ctx: CpiQueryContext,
  options: {
    firstPageSize?: number;
    flowId?: string;
    isStale?: () => boolean;
    onRawSteps?: (rawSteps: CpiTraceRunStep[]) => void;
    onMorePages?: (executedSteps: CpiTraceRunStep[], loaded: number, total: number) => void;
  } = {}
): Promise<CpiTraceRunStep[]> {
  if (!runId) return [];
  const base = buildODataBase(ctx);
  const firstPageSize =
    options.firstPageSize !== undefined
      ? options.firstPageSize
      : await getRunStepsFirstPageSize(options.flowId);
  const firstUrl = `${base}/MessageProcessingLogRuns('${encodeODataKey(
    runId
  )}')/RunSteps?$inlinecount=allpages&$format=json&$top=${firstPageSize}`;

  const firstResp = await CpiApiClient.fetch<ODataResponse<CpiTraceRunStep>>(firstUrl, {
    urlExtension: ctx.urlExtension,
    signal: ctx.signal,
  });
  const firstResults = firstResp?.d?.results || [];
  const totalCount = Math.min(
    parseInt(firstResp?.d?.__count || String(firstResults.length), 10) || firstResults.length,
    RUN_STEPS_MAX
  );

  options.onRawSteps?.(firstResults);

  if (options.onMorePages && totalCount > firstResults.length) {
    (async () => {
      let loaded = firstResults.length;
      try {
        while (loaded < totalCount && !options.isStale?.() && !ctx.signal?.aborted) {
          const pageUrl = `${base}/MessageProcessingLogRuns('${encodeODataKey(
            runId
          )}')/RunSteps?$inlinecount=allpages&$format=json&$top=${RUN_STEPS_PAGE_SIZE}&$skip=${loaded}`;
          const pageResp = await CpiApiClient.fetch<ODataResponse<CpiTraceRunStep>>(pageUrl, {
            urlExtension: ctx.urlExtension,
            signal: ctx.signal,
          });
          const page = pageResp?.d?.results || [];
          if (page.length === 0 || options.isStale?.()) break;
          loaded += page.length;
          options.onRawSteps?.(page);
          options.onMorePages?.(
            page.filter((s) => s.StepStop != null),
            loaded,
            totalCount
          );
        }
      } catch (err) {
        logger.debug('[fetchRunStepsPaginated] Background paging stopped:', err);
      } finally {
        if (loaded < totalCount && !options.isStale?.()) {
          options.onMorePages?.([], loaded, loaded);
        }
      }
    })();
  }

  return firstResults.filter((s) => s.StepStop != null);
}

export async function fetchStepTraceBundle(
  runId: string,
  childCount: number,
  ctx: CpiQueryContext = {}
): Promise<CpiRunStepTrace | null> {
  const base = buildODataBase(ctx);
  const listUrl = `${base}/MessageProcessingLogRunSteps(RunId='${encodeODataKey(
    runId
  )}',ChildCount=${childCount})/TraceMessages?$format=json`;
  const resp = await CpiApiClient.fetch<ODataResponse<{ TraceId: string }>>(listUrl, {
    urlExtension: ctx.urlExtension,
    signal: ctx.signal,
  });
  const sorted = [...(resp?.d?.results || [])].sort(
    (a, b) => Number(a.TraceId) - Number(b.TraceId)
  );
  const traceId = sorted[0]?.TraceId;
  if (!traceId) return null;

  const [body, headersResp, propsResp] = await Promise.all([
    CpiApiClient.fetch<string>(`${base}/TraceMessages(${traceId})/$value`, {
      headers: { Accept: '*/*' },
      urlExtension: ctx.urlExtension,
      signal: ctx.signal,
    }).catch(() => ''),
    CpiApiClient.fetch<ODataResponse<CpiKeyValueItem>>(
      `${base}/TraceMessages(${traceId})/Properties?$format=json`,
      { urlExtension: ctx.urlExtension, signal: ctx.signal }
    ).catch(() => ({ d: { results: [] } })),
    CpiApiClient.fetch<ODataResponse<CpiKeyValueItem>>(
      `${base}/TraceMessages(${traceId})/ExchangeProperties?$format=json`,
      { urlExtension: ctx.urlExtension, signal: ctx.signal }
    ).catch(() => ({ d: { results: [] } })),
  ]);

  return {
    traceId: String(traceId),
    body: typeof body === 'string' ? body : String(body ?? ''),
    headers: headersResp?.d?.results || [],
    properties: propsResp?.d?.results || [],
  };
}

export async function fetchRunStepProperties(
  runId: string,
  childCount: number,
  ctx: CpiQueryContext = {}
): Promise<CpiKeyValueItem[]> {
  const base = buildODataBase(ctx);
  const url = `${base}/MessageProcessingLogRunSteps(RunId='${encodeODataKey(
    runId
  )}',ChildCount=${childCount})/?$expand=RunStepProperties&$format=json`;
  const resp = await CpiApiClient.fetch<{ d?: { RunStepProperties?: { results: CpiKeyValueItem[] } } }>(
    url,
    { urlExtension: ctx.urlExtension, signal: ctx.signal }
  );
  return resp?.d?.RunStepProperties?.results || [];
}

export async function fetchMessageDetails(
  messageGuid: string,
  ctx: CpiQueryContext = {}
): Promise<CpiMessageDetails | null> {
  const base = buildODataBase(ctx);
  const url = `${base}/MessageProcessingLogs('${encodeODataKey(
    messageGuid
  )}')?$format=json&$expand=CustomHeaderProperties`;
  const resp = await CpiApiClient.fetch<{ d?: Record<string, unknown> }>(url, {
    urlExtension: ctx.urlExtension,
    signal: ctx.signal,
  });
  const d = resp?.d;
  if (!d) return null;

  const customHeaders =
    ((d['CustomHeaderProperties'] as { results?: CpiKeyValueItem[] } | undefined)?.results) || [];
  const artifactRaw = d['IntegrationArtifact'] as Record<string, unknown> | undefined;

  return {
    messageGuid: String(d['MessageGuid'] || messageGuid),
    correlationId: d['CorrelationId'] ? String(d['CorrelationId']) : undefined,
    applicationMessageId: d['ApplicationMessageId'] ? String(d['ApplicationMessageId']) : undefined,
    sender: d['Sender'] ? String(d['Sender']) : undefined,
    receiver: d['Receiver'] ? String(d['Receiver']) : undefined,
    status: String(d['Status'] || ''),
    customStatus: d['CustomStatus'] ? String(d['CustomStatus']) : undefined,
    logLevel: String(d['LogLevel'] || ''),
    logStartMs: parseODataTimestampMs(d['LogStart'] as string | undefined),
    logEndMs: parseODataTimestampMs(d['LogEnd'] as string | undefined),
    integrationFlowName: d['IntegrationFlowName'] ? String(d['IntegrationFlowName']) : undefined,
    transactionId: d['TransactionId'] ? String(d['TransactionId']) : undefined,
    artifact: artifactRaw
      ? {
          id: artifactRaw['Id'] ? String(artifactRaw['Id']) : undefined,
          name: artifactRaw['Name'] ? String(artifactRaw['Name']) : undefined,
          type: artifactRaw['Type'] ? String(artifactRaw['Type']) : undefined,
          packageId: artifactRaw['PackageId'] ? String(artifactRaw['PackageId']) : undefined,
          packageName: artifactRaw['PackageName'] ? String(artifactRaw['PackageName']) : undefined,
        }
      : undefined,
    customHeaders,
    errors: [],
  };
}

export async function fetchMessageAttachments(
  messageGuid: string,
  ctx: CpiQueryContext = {}
): Promise<CpiAttachmentSummary[]> {
  const base = buildODataBase(ctx);
  const url = `${base}/MessageProcessingLogs('${encodeODataKey(messageGuid)}')/Attachments?$format=json`;
  const resp = await CpiApiClient.fetch<ODataResponse<CpiAttachmentSummary>>(url, {
    urlExtension: ctx.urlExtension,
    signal: ctx.signal,
  });
  return resp?.d?.results || [];
}

export async function fetchAttachmentBody(
  attachmentId: string,
  ctx: CpiQueryContext = {}
): Promise<string> {
  const base = buildODataBase(ctx);
  const url = `${base}/MessageProcessingLogAttachments('${encodeODataKey(attachmentId)}')/$value`;
  return CpiApiClient.fetch<string>(url, {
    headers: { Accept: '*/*' },
    urlExtension: ctx.urlExtension,
    signal: ctx.signal,
  });
}

export async function fetchPersistStoreEntries(
  messageGuid: string,
  ctx: CpiQueryContext = {}
): Promise<CpiPersistEntrySummary[]> {
  const base = buildODataBase(ctx);
  const url = `${base}/MessageProcessingLogs('${encodeODataKey(messageGuid)}')/MessageStoreEntries?$format=json`;
  const resp = await CpiApiClient.fetch<ODataResponse<CpiPersistEntrySummary>>(url, {
    urlExtension: ctx.urlExtension,
    signal: ctx.signal,
  });
  return resp?.d?.results || [];
}

export async function fetchPersistEntryBody(
  entryId: string,
  ctx: CpiQueryContext = {}
): Promise<string> {
  const base = buildODataBase(ctx);
  const url = `${base}/MessageStoreEntries('${encodeODataKey(entryId)}')/$value`;
  return CpiApiClient.fetch<string>(url, {
    headers: { Accept: '*/*' },
    urlExtension: ctx.urlExtension,
    signal: ctx.signal,
  });
}

export async function fetchPersistEntryProperties(
  entryId: string,
  ctx: CpiQueryContext = {}
): Promise<CpiKeyValueItem[]> {
  const base = buildODataBase(ctx);
  const url = `${base}/MessageStoreEntries('${encodeODataKey(entryId)}')/Properties?$format=json`;
  const resp = await CpiApiClient.fetch<ODataResponse<CpiKeyValueItem>>(url, {
    urlExtension: ctx.urlExtension,
    signal: ctx.signal,
  });
  return resp?.d?.results || [];
}

export async function fetchFailedMessagesCount(
  urlExtension = '',
  lookbackMs = 60 * 60 * 1000,
  signal?: AbortSignal
): Promise<number | null> {
  const since = new Date(Date.now() - lookbackMs).toISOString().slice(0, 19);
  const filter = encodeURIComponent(`Status eq 'FAILED' and LogEnd gt datetime'${since}'`);
  const ext = urlExtension ? `${urlExtension.replace(/^\/+|\/+$/g, '')}/` : '';
  const url = `/${ext}odata/api/v1/MessageProcessingLogs/$count?$filter=${filter}`;
  try {
    const text = await CpiApiClient.fetch<string | number>(url, {
      headers: { Accept: 'text/plain, */*' },
      urlExtension,
      timeoutMs: 8000,
      signal,
    });
    const count = parseInt(String(text), 10);
    return Number.isFinite(count) ? count : null;
  } catch {
    return null;
  }
}

function parseODataDateTime(raw: string): { dateStr: string; timeStr: string; timestamp: number } {
  if (!raw) {
    const now = new Date();
    return {
      dateStr: now.toISOString().substring(0, 10),
      timeStr: now.toLocaleTimeString([], { hour12: false }),
      timestamp: now.getTime(),
    };
  }

  const timestamp = parseODataTimestampMs(raw) ?? Date.now();
  const d = new Date(timestamp);

  const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
  const timeStr = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(
    2,
    '0'
  )}:${String(d.getSeconds()).padStart(2, '0')}`;

  return { dateStr, timeStr, timestamp };
}
