/**
 * Artifact Undeploy Manager.
 * Triggers DeleteContentCommand via SAP CPI Operations API (matching CPI-Helper plugins/undeploy.js).
 */

import { CpiApiClient } from './api';
import { fetchRuntimeArtifactInfo } from './tenant';
import { logger } from '../../common/logger';

export interface UndeployOptions {
  flowId: string;
  urlExtension?: string;
  runtimeLocationId?: string;
  tenantId?: string | null;
  artifactUuid?: string | null;
}

export async function undeployArtifact(options: UndeployOptions): Promise<{ ok: boolean; message: string }> {
  const { flowId, urlExtension = '', runtimeLocationId = 'cloudintegration' } = options;
  if (!flowId) {
    return { ok: false, message: 'No active artifact selected.' };
  }

  let tenantId = options.tenantId;
  let artifactUuid = options.artifactUuid;

  if (!tenantId || !artifactUuid) {
    const info = await fetchRuntimeArtifactInfo(flowId, runtimeLocationId, urlExtension);
    if (info) {
      tenantId = tenantId || info.tenantId;
      artifactUuid = artifactUuid || info.id;
    }
  }

  if (!artifactUuid || !tenantId) {
    return {
      ok: false,
      message: `Artifact "${flowId}" is not currently deployed on ${runtimeLocationId}.`,
    };
  }

  const ext = urlExtension ? `${urlExtension.replace(/^\/+|\/+$/g, '')}/` : '';
  const edgeExt =
    runtimeLocationId && runtimeLocationId !== 'cloudintegration'
      ? `&runtimeLocationId=${encodeURIComponent(runtimeLocationId)}`
      : '';
  const body = `artifactIds=${encodeURIComponent(artifactUuid)}&tenantId=${encodeURIComponent(
    tenantId
  )}${edgeExt}`;

  try {
    await CpiApiClient.fetch(`/${ext}Operations/com.sap.it.nm.commands.deploy.DeleteContentCommand`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        Accept: '*/*',
      },
      body,
      useCsrf: true,
      urlExtension,
    });
    logger.info(`[undeploy] Triggered undeploy for ${flowId} (${artifactUuid})`);
    return { ok: true, message: `Undeploy triggered for ${flowId}.` };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logger.error(`[undeploy] Failed for ${flowId}:`, msg);
    return { ok: false, message: `Undeploy failed: ${msg}` };
  }
}
