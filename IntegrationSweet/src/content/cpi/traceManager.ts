/**
 * Trace Manager.
 * Toggles trace mode on deployed iFlows and maintains persistent keep-alive
 * via chrome.storage.local timestamps (surviving SPA navigation & reloads).
 */

import { CpiApiClient } from './api';
import { logger } from '../../common/logger';
import { storageGet, storageSet, storageRemove } from '../../platform/chromeAdapter';

const TRACE_REFRESH_WINDOW_MIN_MS = 8.5 * 60 * 1000;
const TRACE_REFRESH_WINDOW_MAX_MS = 20 * 60 * 1000;
const TRACE_ACTIVE_TTL_MS = 11 * 60 * 1000;

export class TraceManager {
  private static keepAliveTimer: number | null = null;
  private static activeFlowId: string | null = null;
  private static activeUrlExtension = '';
  private static activeRuntimeLocationId = 'cloudintegration';
  private static isTraceActive = false;

  public static getStatus(): boolean {
    return this.isTraceActive;
  }

  public static getStorageKey(flowId: string, runtimeLocationId = 'cloudintegration'): string {
    return `ih_powertrace_${flowId}_${runtimeLocationId || 'cloudintegration'}`;
  }

  /**
   * Restores trace active status from storage after SPA navigation or reload.
   */
  public static async syncStatusFromStorage(
    flowId: string,
    runtimeLocationId = 'cloudintegration'
  ): Promise<boolean> {
    if (!flowId) {
      this.isTraceActive = false;
      return false;
    }
    const key = this.getStorageKey(flowId, runtimeLocationId);
    const data = await storageGet<Record<string, string | number>>('local', [key]);
    const rawTs = Number(data[key]);
    const active = Number.isFinite(rawTs) && rawTs > 0 && Date.now() - rawTs < TRACE_ACTIVE_TTL_MS;
    this.isTraceActive = active;
    if (active) {
      this.activeFlowId = flowId;
      this.activeRuntimeLocationId = runtimeLocationId;
    }
    if (typeof document !== 'undefined') {
      document.dispatchEvent(
        new CustomEvent('ih:trace-status-changed', {
          detail: { flowId, isTrace: active },
        })
      );
    }
    return active;
  }

  /**
   * Checks storage window (8.5m .. 20m) and retriggers TRACE if keep-alive is enabled.
   */
  public static async checkAndRefreshIfDue(
    flowId: string,
    urlExtension = '',
    runtimeLocationId = 'cloudintegration'
  ): Promise<void> {
    if (!flowId) return;
    const prefs = await storageGet<{ traceKeepAlive?: boolean }>('local', ['traceKeepAlive']);
    if (prefs.traceKeepAlive === false) return;

    const key = this.getStorageKey(flowId, runtimeLocationId);
    const data = await storageGet<Record<string, string | number>>('local', [key]);
    const rawTs = Number(data[key]);
    if (!Number.isFinite(rawTs) || rawTs <= 0) return;

    const elapsed = Date.now() - rawTs;
    if (elapsed >= TRACE_REFRESH_WINDOW_MIN_MS && elapsed < TRACE_REFRESH_WINDOW_MAX_MS) {
      await this.setLogLevel(flowId, 'TRACE', urlExtension, runtimeLocationId);
    }
  }

  /**
   * Sets log level on the active artifact (TRACE or INFO).
   */
  public static async setLogLevel(
    flowId: string,
    level: 'TRACE' | 'INFO' | 'DEBUG',
    urlExtension = '',
    runtimeLocationId = 'cloudintegration'
  ): Promise<boolean> {
    if (!flowId) return false;

    this.activeFlowId = flowId;
    this.activeUrlExtension = urlExtension;
    this.activeRuntimeLocationId = runtimeLocationId || 'cloudintegration';
    const isTrace = level === 'TRACE';
    const ext = urlExtension ? `${urlExtension.replace(/^\/+|\/+$/g, '')}/` : '';
    const storageKey = this.getStorageKey(flowId, this.activeRuntimeLocationId);

    const payloadObj: Record<string, string> = {
      artifactSymbolicName: flowId,
      mplLogLevel: level.toUpperCase(),
      nodeType: 'IFLMAP',
    };
    if (this.activeRuntimeLocationId) {
      payloadObj['runtimeLocationId'] = this.activeRuntimeLocationId;
    }
    const payload = JSON.stringify(payloadObj);
    const commandUrl = `/${ext}Operations/com.sap.it.op.tmn.commands.dashboard.webui.IntegrationComponentSetMplLogLevelCommand`;

    const applySuccessState = async (): Promise<void> => {
      this.isTraceActive = isTrace;
      if (isTrace) {
        await storageSet('local', { [storageKey]: Date.now() });
        const prefs = await storageGet<{ traceKeepAlive?: boolean }>('local', ['traceKeepAlive']);
        if (prefs.traceKeepAlive !== false) {
          this.startKeepAlive(flowId, urlExtension, this.activeRuntimeLocationId);
        } else {
          this.stopKeepAlive(false);
        }
      } else {
        await storageRemove('local', [storageKey]);
        this.stopKeepAlive(true);
      }
      if (typeof document !== 'undefined') {
        document.dispatchEvent(
          new CustomEvent('ih:trace-status-changed', {
            detail: { flowId, isTrace },
          })
        );
      }
    };

    try {
      await CpiApiClient.fetch(commandUrl, {
        method: 'POST',
        headers: {
          Accept: 'application/xml',
          'Content-Type': 'application/json;charset=UTF-8',
        },
        body: payload,
        useCsrf: true,
        urlExtension,
      });
      await applySuccessState();
      logger.info(`[TraceManager] Set log level to ${level} for flow [${flowId}]`);
      return true;
    } catch (err) {
      logger.warn(`[TraceManager] Primary setLogLevel failed for [${flowId}], trying without Accept:`, err);
      try {
        await CpiApiClient.fetch(commandUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json;charset=UTF-8' },
          body: payload,
          useCsrf: true,
          urlExtension,
        });
        await applySuccessState();
        return true;
      } catch (fallbackErr) {
        logger.error(`[TraceManager] Failed to set log level for [${flowId}]:`, fallbackErr);
        return false;
      }
    }
  }

  public static startKeepAlive(
    flowId: string,
    urlExtension = '',
    runtimeLocationId = 'cloudintegration'
  ): void {
    this.stopKeepAlive(false);
    this.activeFlowId = flowId;
    this.activeUrlExtension = urlExtension;
    this.activeRuntimeLocationId = runtimeLocationId || 'cloudintegration';
    this.isTraceActive = true;

    this.keepAliveTimer = window.setInterval(async () => {
      if (!this.activeFlowId) {
        this.stopKeepAlive(true);
        return;
      }
      const prefs = await storageGet<{ traceKeepAlive?: boolean }>('local', ['traceKeepAlive']);
      if (prefs.traceKeepAlive === false) {
        this.stopKeepAlive(false);
        return;
      }
      logger.info(`[TraceManager] Refreshing trace keep-alive for flow [${this.activeFlowId}]...`);
      await this.setLogLevel(
        this.activeFlowId,
        'TRACE',
        this.activeUrlExtension,
        this.activeRuntimeLocationId
      );
    }, TRACE_REFRESH_WINDOW_MIN_MS);
  }

  public static stopKeepAlive(clearActive = true): void {
    if (this.keepAliveTimer !== null) {
      clearInterval(this.keepAliveTimer);
      this.keepAliveTimer = null;
    }
    if (clearActive) {
      this.isTraceActive = false;
    }
  }
}
