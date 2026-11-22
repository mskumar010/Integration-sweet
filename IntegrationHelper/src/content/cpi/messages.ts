/**
 * Message Processing Logs (MPL) Fetcher.
 * Retrieves the latest processed message executions and trace runs for the active iFlow.
 */

import { CpiApiClient } from './api';
import { logger } from '../../common/logger';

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

interface ODataResponse<T> {
  d: {
    results: T[];
  };
}

export async function fetchRecentMessages(
  flowId: string,
  urlExtension = '',
  top = 20
): Promise<CpiMessageItem[]> {
  if (!flowId) return [];

  const url = `/${urlExtension}odata/api/v1/MessageProcessingLogs?$filter=IntegrationFlowName eq '${encodeURIComponent(
    flowId
  )}' and Status ne 'DISCARDED'&$top=${top}&$format=json&$orderby=LogEnd desc&$select=Status,LogEnd,LogStart,MessageGuid,LogLevel,AlternateWebLink,IntegrationFlowName`;

  try {
    const data = await CpiApiClient.fetch<ODataResponse<Record<string, unknown>>>(url);
    const results = data?.d?.results || [];

    return results.map((item) => {
      const rawStart = String(item.LogStart || '');
      const rawEnd = String(item.LogEnd || '');
      const { dateStr, timeStr, timestamp } = parseODataDateTime(rawEnd || rawStart);

      return {
        messageGuid: String(item.MessageGuid || ''),
        status: String(item.Status || 'UNKNOWN'),
        logStart: rawStart ? parseODataTime(rawStart) : timeStr,
        logEnd: timeStr,
        dateStr,
        timeStr,
        rawTimestamp: timestamp,
        logLevel: String(item.LogLevel || 'INFO'),
        flowName: String(item.IntegrationFlowName || flowId),
        alternateWebLink: item.AlternateWebLink ? String(item.AlternateWebLink) : undefined,
      };
    });
  } catch (err) {
    logger.warn('[fetchRecentMessages] Error loading messages:', err);
    return [];
  }
}

/**
 * Retrieves the RunId for a given MessageGuid.
 */
export async function fetchMessageRunId(messageGuid: string, urlExtension = ''): Promise<string | null> {
  if (!messageGuid) return null;
  const url = `/${urlExtension}odata/api/v1/MessageProcessingLogs('${messageGuid}')/Runs?$format=json`;

  try {
    const data = await CpiApiClient.fetch<ODataResponse<{ Id: string; OverallState: string }>>(url);
    const results = data?.d?.results || [];
    if (results.length === 0) return null;

    // Prefer second run if multiple and status not completed (CPI Helper convention)
    const first = results[0];
    if (results.length > 1 && first && first.OverallState !== 'COMPLETED' && results[1]) {
      return results[1].Id;
    }
    return first?.Id || null;
  } catch (err) {
    logger.warn(`[fetchMessageRunId] Error loading runs for [${messageGuid}]:`, err);
    return null;
  }
}

/**
 * Retrieves executed run steps for a specific trace RunId.
 */
export async function fetchRunSteps(runId: string, urlExtension = ''): Promise<CpiTraceRunStep[]> {
  if (!runId) return [];
  const url = `/${urlExtension}odata/api/v1/MessageProcessingLogRuns('${runId}')/RunSteps?$format=json`;

  try {
    const data = await CpiApiClient.fetch<ODataResponse<CpiTraceRunStep>>(url);
    return data?.d?.results || [];
  } catch (err) {
    logger.warn(`[fetchRunSteps] Error loading run steps for [${runId}]:`, err);
    return [];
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

  const match = raw.match(/\/Date\((\d+)\)\//);
  const timestamp = match && match[1] ? parseInt(match[1], 10) : Date.parse(raw) || Date.now();
  const d = new Date(timestamp);

  const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const timeStr = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;

  return { dateStr, timeStr, timestamp };
}

function parseODataTime(raw: string): string {
  const { timeStr } = parseODataDateTime(raw);
  return timeStr;
}
