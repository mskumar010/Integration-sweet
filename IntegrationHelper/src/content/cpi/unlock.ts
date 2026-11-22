/**
 * Artifact Unlock Manager.
 * Checks whether an artifact is locked by another user/session
 * and releases editing locks directly via /api/v1/Locks.
 */

import { CpiApiClient } from './api';
import { logger } from '../../common/logger';

export interface LockInfo {
  isLocked: boolean;
  lockedBy?: string;
  lockedAt?: string;
  lockId?: string;
}

export class UnlockManager {
  /**
   * Checks if an artifact has an active edit lock.
   */
  public static async checkLock(artifactId: string): Promise<LockInfo> {
    if (!artifactId) return { isLocked: false };

    try {
      const url = `/api/v1/Locks('${encodeURIComponent(artifactId)}')?$format=json`;
      const resp = await CpiApiClient.fetch<{ d?: { ResourceId?: string; UserId?: string; LockTime?: string } }>(url);

      if (resp?.d?.ResourceId) {
        return {
          isLocked: true,
          lockedBy: resp.d.UserId,
          lockedAt: resp.d.LockTime,
          lockId: resp.d.ResourceId,
        };
      }
    } catch {
      // 404 means not locked
    }

    return { isLocked: false };
  }

  /**
   * Unlocks an artifact by deleting its lock entity.
   */
  public static async releaseLock(artifactId: string): Promise<boolean> {
    if (!artifactId) return false;

    try {
      const url = `/api/v1/Locks('${encodeURIComponent(artifactId)}')`;
      await CpiApiClient.fetch(url, {
        method: 'DELETE',
        useCsrf: true,
      });

      logger.info(`[UnlockManager] Successfully released lock for [${artifactId}]`);
      return true;
    } catch (err) {
      logger.error(`[UnlockManager] Failed to release lock for [${artifactId}]:`, err);
      return false;
    }
  }
}
