/**
 * SAP CPI Workspace & iFlow Resource Helpers.
 * Shared across XML-to-XSD, topology loading, and script/XSLT/mapping editor plugins.
 */

import { CpiApiClient } from './api';

export interface WorkspaceSummary {
  id?: string;
  technicalName?: string;
  name?: string;
}

export interface WorkspaceArtifactSummary {
  id?: string;
  entityID?: string;
  tooltip?: string;
  name?: string;
  type?: string;
}

export interface IflowResourceEntry {
  persistenceValue?: string;
  name?: string;
  resourceType?: string;
}

function prefixExt(urlExtension = ''): string {
  const cleaned = urlExtension.replace(/^\/+|\/+$/g, '');
  return cleaned ? `${cleaned}/` : '';
}

/**
 * Resolves the internal iFlow entityID for a flow inside a workspace package.
 */
export async function resolveIflowEntityId(
  packageId: string | null | undefined,
  flowId: string,
  urlExtension = ''
): Promise<string> {
  if (!packageId) {
    throw new Error('Open the iFlow from its integration package first.');
  }
  const root = `/${prefixExt(urlExtension)}api/1.0/workspace`;
  const workspaces = await CpiApiClient.fetch<WorkspaceSummary[]>(`${root}/`, {
    urlExtension,
  });
  const ws = Array.isArray(workspaces)
    ? workspaces.find((item) => item.technicalName === packageId)
    : undefined;
  if (!ws?.id) {
    throw new Error(`Package '${packageId}' not found in workspace.`);
  }

  const artifacts = await CpiApiClient.fetch<WorkspaceArtifactSummary[]>(
    `${root}/${encodeURIComponent(ws.id)}/artifacts/`,
    { urlExtension }
  );
  const artifact = Array.isArray(artifacts)
    ? artifacts.find((item) => item.tooltip === flowId || item.name === flowId)
    : undefined;
  const entityId = artifact?.entityID || artifact?.id;
  if (!entityId) {
    throw new Error(`Artifact '${flowId}' not found in package '${packageId}'.`);
  }
  return entityId;
}

/**
 * Lists existing component resources inside an iFlow (XSD, Groovy, XSLT, etc.).
 */
export async function listIflowResources(
  entityId: string,
  query: string,
  urlExtension = ''
): Promise<IflowResourceEntry[]> {
  const resourceUrl = `/${prefixExt(urlExtension)}api/1.0/iflow/${encodeURIComponent(
    entityId
  )}/component/defaultResource/resource`;
  const data = await CpiApiClient.fetch<IflowResourceEntry[]>(
    query ? `${resourceUrl}?${query}` : resourceUrl,
    { urlExtension }
  );
  return Array.isArray(data) ? data : [];
}

/**
 * Uploads a text resource file into an active Edit-mode iFlow via SAP CPI multipart uploader.
 */
export async function uploadIflowResource(
  entityId: string,
  options: {
    fileName: string;
    content: string;
    mimeType?: string;
    contentType: string;
    resourceType: string;
    writeLocation: string;
    fileExtensions?: string;
    urlExtension?: string;
  }
): Promise<string> {
  const {
    fileName,
    content,
    mimeType = 'text/plain',
    contentType,
    resourceType,
    writeLocation,
    fileExtensions = resourceType,
    urlExtension = '',
  } = options;

  const resourceUrl = `/${prefixExt(urlExtension)}api/1.0/iflow/${encodeURIComponent(
    entityId
  )}/component/defaultResource/resource`;
  const uploadQuery = `attributeKey=default&writeLocation=${encodeURIComponent(
    writeLocation
  )}&fileExtensions=${encodeURIComponent(
    fileExtensions
  )}&helpServiceName=resourceLookupService&resourceType=${encodeURIComponent(resourceType)}`;

  const form = new FormData();
  form.append('__uploader2[]', new File([content], fileName, { type: mimeType }));
  form.append('_charset_', 'UTF-8');
  form.append(
    '__uploader2-data',
    JSON.stringify({
      additionalData: [{ fileName, contentType, sourceResourceType: resourceType }],
    })
  );

  const resp = await CpiApiClient.fetch<{
    responsesValue?: Array<{ errorCode?: string; errorMessage?: string; persistenceValue?: string }>;
  }>(`${resourceUrl}?${uploadQuery}`, {
    method: 'POST',
    body: form,
    useCsrf: true,
    urlExtension,
  });

  const result = resp?.responsesValue?.[0];
  if (result?.errorCode) {
    throw new Error(result.errorMessage || `SAP refused resource (${result.errorCode}).`);
  }
  if (!result?.persistenceValue) {
    throw new Error('SAP uploaded without returning persistenceValue. Check iFlow Resources tab.');
  }
  return result.persistenceValue;
}

/**
 * Reads a text resource from an iFlow workspace entity.
 */
export async function fetchIflowResourceText(
  entityId: string,
  resourcePath: string,
  urlExtension = ''
): Promise<string> {
  const cleanedPath = resourcePath.replace(/^\/+/, '');
  const url = `/${prefixExt(urlExtension)}api/1.0/iflow/${encodeURIComponent(
    entityId
  )}/${cleanedPath}`;
  return CpiApiClient.fetch<string>(url, {
    headers: { Accept: '*/*' },
    urlExtension,
  });
}
