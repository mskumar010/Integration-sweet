/**
 * SAP CPI Security Materials (Credentials) Client.
 * Aligned with CPI Helper Mode-Script.js (`SecurityMaterialsListCommand`),
 * fixing the `=== 'DEPLOYED'` filter bug and providing strict TypeScript types.
 */

import { CpiApiClient } from './api';
import { normalizeUrlExtension } from '../../common/navigation';
import { logger } from '../../common/logger';

export interface SecurityMaterialEntry {
  name: string;
  type: string;
  categoryKey: string;
  categoryLabel: string;
  deployState: string;
}

interface RawTag {
  name?: string;
  value?: string;
}

interface RawArtifactInformation {
  name?: string;
  type?: string;
  deployState?: string;
  tags?: RawTag[];
}

const MATERIAL_CATEGORY_LABELS: Record<string, string> = {
  CloudFoundry: 'OAuth2 SAML Bearer Assertion (BTP CF)',
  default: 'User Credentials',
  openconnectors: 'User Credentials (Open Connectors)',
  client_credentials: 'OAuth2 Client Credentials',
  SuccessFactors: 'OAuth2 SAML Bearer Assertion (SuccessFactors)',
  successfactors: 'User Credentials (SuccessFactors)',
  CloudSystem: 'OAuth2 SAML Bearer Assertion (BTP Neo)',
  Generic: 'OAuth2 Authorization Code (Generic)',
  Microsoft_365: 'OAuth2 Authorization Code (Microsoft 365)',
};

function getTagValue(tags: RawTag[] | undefined, tagName: string): string | null {
  if (!Array.isArray(tags)) return null;
  const hit = tags.find((t) => t?.name === tagName);
  return typeof hit?.value === 'string' && hit.value ? hit.value : null;
}

/**
 * Parses SAP CPI SecurityMaterialsListCommand JSON payload into sorted entries.
 */
export function parseSecurityMaterialsResponse(raw: unknown): SecurityMaterialEntry[] {
  if (!raw || typeof raw !== 'object') return [];
  const artifacts = (raw as { artifactInformations?: unknown }).artifactInformations;
  if (!Array.isArray(artifacts)) return [];

  const entries: SecurityMaterialEntry[] = [];
  for (const item of artifacts as RawArtifactInformation[]) {
    if (!item || item.deployState !== 'DEPLOYED' || !item.name) continue;

    let categoryKey = getTagValue(item.tags, 'sec:credential.kind');
    if (!categoryKey && item.type === 'TOKEN_CREDENTIAL') {
      categoryKey = getTagValue(item.tags, 'provider');
    }
    if (!categoryKey) {
      categoryKey = item.type || 'other';
    }
    if (categoryKey === 'oauth2:default') {
      categoryKey = getTagValue(item.tags, 'sec:grant.type') || categoryKey;
    } else if (categoryKey === 'OAuth2SAMLBearerAssertion') {
      categoryKey = getTagValue(item.tags, 'targetSystemType') || categoryKey;
    }

    entries.push({
      name: String(item.name),
      type: String(item.type || ''),
      categoryKey,
      categoryLabel: MATERIAL_CATEGORY_LABELS[categoryKey] || categoryKey,
      deployState: String(item.deployState),
    });
  }

  return entries.sort((a, b) => a.name.localeCompare(b.name));
}

export async function fetchSecurityMaterials(
  urlExtension = '',
  signal?: AbortSignal
): Promise<SecurityMaterialEntry[]> {
  const ext = normalizeUrlExtension(urlExtension);
  const url = `/${ext}Operations/com.sap.it.km.api.commands.SecurityMaterialsListCommand`;
  try {
    const data = await CpiApiClient.fetch<Record<string, unknown>>(url, {
      urlExtension,
      headers: { Accept: 'application/json' },
      signal,
    });
    return parseSecurityMaterialsResponse(data);
  } catch (err) {
    logger.warn('[credentials] Failed to load SecurityMaterialsListCommand:', err);
    throw err;
  }
}
