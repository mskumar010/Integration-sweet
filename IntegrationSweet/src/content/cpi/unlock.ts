/**
 * SAP CPI Designtime Lock Manager.
 * Queries /odata/api/v1/IntegrationDesigntimeLocks, matches ArtifactId,
 * and deletes locks by ResourceId (matching CPI-Helper plugins/unlock.js).
 */

import { CpiApiClient, encodeODataKey, parseODataTimestampMs } from './api';
import { buildODataBase, type CpiQueryContext } from './messages';
import { logger } from '../../common/logger';

export interface DesigntimeLockRecord {
  ResourceId?: string;
  ArtifactId?: string;
  ArtifactName?: string;
  PackageName?: string;
  CreatedBy?: string;
  CreatedAt?: string;
}

export interface LockInfo {
  isLocked: boolean;
  resourceId?: string;
  artifactId?: string;
  artifactName?: string;
  packageName?: string;
  lockedBy?: string;
  lockedAt?: string;
  lockedAtMs?: number | null;
}

export class UnlockManager {
  /**
   * Lists all designtime locks and matches the target artifactId or packageId.
   */
  public static async checkLock(
    artifactId: string,
    ctx: CpiQueryContext = {}
  ): Promise<LockInfo> {
    if (!artifactId) return { isLocked: false };

    try {
      const base = buildODataBase(ctx);
      const url = `${base}/IntegrationDesigntimeLocks?$format=json`;
      const resp = await CpiApiClient.fetch<{ d?: { results?: DesigntimeLockRecord[] } }>(url, {
        urlExtension: ctx.urlExtension,
        signal: ctx.signal,
      });

      const locks = resp?.d?.results || [];
      const lock = locks.find((entry) => entry.ArtifactId === artifactId);

      if (lock?.ResourceId) {
        return {
          isLocked: true,
          resourceId: lock.ResourceId,
          artifactId: lock.ArtifactId,
          artifactName: lock.ArtifactName,
          packageName: lock.PackageName,
          lockedBy: lock.CreatedBy,
          lockedAt: lock.CreatedAt,
          lockedAtMs: parseODataTimestampMs(lock.CreatedAt),
        };
      }
    } catch (err) {
      logger.debug(`[UnlockManager] checkLock failed for [${artifactId}]:`, err);
    }

    return { isLocked: false };
  }

  /**
   * Unlocks an artifact or package by deleting its IntegrationDesigntimeLocks(ResourceId='...') entity.
   */
  public static async releaseLock(
    artifactIdOrResourceId: string,
    ctx: CpiQueryContext & { resourceId?: string } = {}
  ): Promise<boolean> {
    if (!artifactIdOrResourceId && !ctx.resourceId) return false;

    try {
      let resourceId = ctx.resourceId;
      if (!resourceId) {
        const current = await this.checkLock(artifactIdOrResourceId, ctx);
        resourceId = current.resourceId;
      }
      if (!resourceId) {
        return false;
      }

      const base = buildODataBase(ctx);
      const url = `${base}/IntegrationDesigntimeLocks(ResourceId='${encodeODataKey(resourceId)}')`;
      await CpiApiClient.fetch(url, {
        method: 'DELETE',
        useCsrf: true,
        urlExtension: ctx.urlExtension,
      });

      logger.info(`[UnlockManager] Released designtime lock ResourceId=[${resourceId}]`);
      return true;
    } catch (err) {
      logger.error(`[UnlockManager] Failed to release lock for [${artifactIdOrResourceId}]:`, err);
      return false;
    }
  }
}
