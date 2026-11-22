/**
 * Trace Manager.
 * Toggles trace mode on deployed iFlows and keeps trace active
 * by periodically refreshing the trace log level before the 10-minute timeout.
 */

import { CpiApiClient } from './api';
import { logger } from '../../common/logger';

export class TraceManager {
  private static keepAliveTimer: number | null = null;
  private static activeFlowId: string | null = null;
  private static isTraceActive = false;

  public static getStatus(): boolean {
    return this.isTraceActive;
  }

  /**
   * Sets log level on the active artifact (TRACE or INFO).
   */
  public static async setLogLevel(
    flowId: string,
    level: 'TRACE' | 'INFO' | 'DEBUG',
    urlExtension = '',
    runtimeLocationId = ''
  ): Promise<boolean> {
    if (!flowId) return false;

    this.activeFlowId = flowId;
    const isTrace = level === 'TRACE';

    try {
      // 1. Primary endpoint: IntegrationComponentSetMplLogLevelCommand
      const commandUrl = `/${urlExtension}Operations/com.sap.it.op.tmn.commands.dashboard.webui.IntegrationComponentSetMplLogLevelCommand`;
      const payloadObj: Record<string, string> = {
        artifactSymbolicName: flowId,
        mplLogLevel: level.toUpperCase(),
        nodeType: 'IFLMAP',
      };
      if (runtimeLocationId) {
        payloadObj.runtimeLocationId = runtimeLocationId;
      }
      const payload = JSON.stringify(payloadObj);

      await CpiApiClient.fetch(commandUrl, {
        method: 'POST',
        headers: {
          Accept: 'application/xml',
          'Content-Type': 'application/json;charset=UTF-8',
        },
        body: payload,
        useCsrf: true,
      });

      this.isTraceActive = isTrace;
      logger.info(`[TraceManager] Set log level to ${level} for flow [${flowId}]`);

      if (isTrace) {
        this.startKeepAlive(flowId, urlExtension);
      } else {
        this.stopKeepAlive();
      }

      return true;
    } catch (err) {
      logger.warn(`[TraceManager] Primary setLogLevel with Accept application/xml failed for [${flowId}], trying fallback:`, err);

      // Fallback 1: Retry command without explicit Accept header
      try {
        const commandUrl = `/${urlExtension}Operations/com.sap.it.op.tmn.commands.dashboard.webui.IntegrationComponentSetMplLogLevelCommand`;
        await CpiApiClient.fetch(commandUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json;charset=UTF-8',
          },
          body: JSON.stringify({
            artifactSymbolicName: flowId,
            mplLogLevel: level.toUpperCase(),
            nodeType: 'IFLMAP',
          }),
          useCsrf: true,
        });

        this.isTraceActive = isTrace;
        if (isTrace) {
          this.startKeepAlive(flowId, urlExtension);
        } else {
          this.stopKeepAlive();
        }
        return true;
      } catch (fallback1Err) {
        logger.warn(`[TraceManager] Primary fallback without Accept header failed, trying runtime artifact PUT:`, fallback1Err);
      }

      // Fallback 2: PUT to IntegrationRuntimeArtifacts
      try {
        const fallbackUrl = `/api/v1/IntegrationRuntimeArtifacts('${flowId}')`;
        await CpiApiClient.fetch(fallbackUrl, {
          method: 'PUT',
          headers: {
            Accept: 'application/xml',
            'Content-Type': 'application/json;charset=UTF-8',
          },
          body: JSON.stringify({ LogLevel: level.toUpperCase() }),
          useCsrf: true,
        });

        this.isTraceActive = isTrace;
        if (isTrace) {
          this.startKeepAlive(flowId, urlExtension);
        } else {
          this.stopKeepAlive();
        }
        return true;
      } catch (fallbackErr) {
        logger.error(`[TraceManager] Failed to set log level for [${flowId}]:`, fallbackErr);
        return false;
      }
    }
  }

  /**
   * Starts periodic keep-alive: retriggers trace every 8.5 minutes (510,000 ms).
   */
  public static startKeepAlive(flowId: string, urlExtension = ''): void {
    this.stopKeepAlive();
    this.activeFlowId = flowId;
    this.isTraceActive = true;

    // 8.5 minutes
    const intervalMs = 8.5 * 60 * 1000;
    this.keepAliveTimer = window.setInterval(async () => {
      if (!this.activeFlowId) {
        this.stopKeepAlive();
        return;
      }
      logger.info(`[TraceManager] Refreshing trace keep-alive for flow [${this.activeFlowId}]...`);
      await this.setLogLevel(this.activeFlowId, 'TRACE', urlExtension);
    }, intervalMs);

    logger.info(`[TraceManager] Trace keep-alive active for [${flowId}]. Retriggering every 8.5 minutes.`);
  }

  public static stopKeepAlive(): void {
    if (this.keepAliveTimer !== null) {
      clearInterval(this.keepAliveTimer);
      this.keepAliveTimer = null;
    }
    this.isTraceActive = false;
    logger.info('[TraceManager] Trace keep-alive stopped.');
  }
}
