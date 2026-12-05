/**
 * Undeploy Plugin (CPI Helper compatible).
 * Triggers DeleteContentCommand via Operations API for the active artifact.
 */

import { undeployArtifact } from '../../content/cpi/undeploy';
import { clearAndAppend, el } from '../../content/ui/dom';
import type { CpiHelperCompatiblePlugin } from '../types';

export const undeployPlugin: CpiHelperCompatiblePlugin = {
  metadataVersion: '1.0.0',
  id: 'undeploy',
  name: 'Undeploy Artifact',
  version: '1.0.0',
  author: 'Integration Sweet / CPI Helper',
  description: 'Adds a quick Undeploy action for the currently open integration artifact.',
  defaultActive: true,
  settings: {},
  toolbarButton: {
    title: 'Undeploy (Plugin)',
    condition: (helper) => Boolean(helper.currentIflowId || helper.currentArtifactId),
    onClick(helper) {
      const flowId = helper.currentIflowId || helper.currentArtifactId || '';
      if (!flowId) return;

      const confirmBtn = el('button', {
        type: 'button',
        className: 'ih-btn-danger',
        textContent: `Confirm Undeploy "${flowId}"`,
      });
      const statusEl = el('div', { style: 'margin-top: 8px; font-size: 12px;' });

      const box = el(
        'div',
        undefined,
        el('p', {
          textContent: `Are you sure you want to undeploy "${flowId}" from runtime "${helper.runtimeLocationId}"?`,
          style: 'margin: 0 0 12px;',
        }),
        confirmBtn,
        statusEl
      );

      confirmBtn.addEventListener('click', async () => {
        confirmBtn.setAttribute('disabled', 'true');
        const res = await undeployArtifact({
          flowId,
          urlExtension: helper.urlExtension,
          runtimeLocationId: helper.runtimeLocationId,
        });
        clearAndAppend(statusEl, el('span', { textContent: res.message }));
        helper.functions.toast(res.message, 'Undeploy', res.ok ? 'success' : 'error');
        helper.functions.refreshMessages?.();
      });

      helper.functions.popup(box, `Undeploy ${flowId}`);
    },
  },
};
