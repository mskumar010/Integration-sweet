/**
 * Unlock Plugin (CPI Helper compatible).
 * Checks & releases IntegrationDesigntimeLocks for the open artifact or package.
 */

import { UnlockManager } from '../../content/cpi/unlock';
import type { CpiHelperCompatiblePlugin } from '../types';

export const unlockPlugin: CpiHelperCompatiblePlugin = {
  metadataVersion: '1.0.0',
  id: 'unlock',
  name: 'Unlock Artifact',
  version: '1.0.0',
  author: 'Integration Sweet / CPI Helper',
  description: 'Checks and releases SAP Cloud Integration designtime edit locks.',
  defaultActive: true,
  settings: {},
  toolbarButton: {
    title: 'Unlock',
    condition: (helper) => Boolean(helper.currentArtifactId || helper.currentPackageId),
    async onClick(helper) {
      const targetId = helper.currentArtifactId || helper.currentPackageId || '';
      if (!targetId) {
        helper.functions.toast('Open an artifact or package first.', 'Unlock', 'warning');
        return;
      }

      const lock = await UnlockManager.checkLock(targetId, {
        urlExtension: helper.urlExtension,
        runtimePathExtension: helper.runtimePathExtension,
      });
      if (!lock.isLocked || !lock.resourceId) {
        helper.functions.toast(`No designtime lock found for "${targetId}".`, 'Unlock', 'info');
        return;
      }

      const released = await UnlockManager.releaseLock(targetId, {
        urlExtension: helper.urlExtension,
        resourceId: lock.resourceId,
      });
      if (released) {
        helper.functions.toast(
          `Released lock held by ${lock.lockedBy || 'unknown user'}.`,
          'Unlocked',
          'success'
        );
      } else {
        helper.functions.toast('Failed to release designtime lock.', 'Unlock Error', 'error');
      }
    },
  },
};
