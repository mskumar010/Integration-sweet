/**
 * CPI Tenant, Environment, Runtime Location, and Host Customization Service.
 * Handles CF vs Neo detection, RuntimeLocationListCommand discovery,
 * active artifact/package extraction, and workspace model/topology loading.
 */

import { detectCpiArtifact } from '../../common/urlMatcher';
import { CpiApiClient } from './api';
import { logger } from '../../common/logger';
import type { BpmnSequenceFlow, BpmnTopology } from '../../common/iflwParser';
import { storageGet, storageSet } from '../../platform/chromeAdapter';

export interface RuntimeLocation {
  id: string;
  state: string;
  type: string;
  typeId: string;
}

export interface RuntimeArtifactInfo {
  id: string;
  symbolicName: string;
  name: string;
  version: string;
  deployState: string;
  deployedOn: string | null;
  deployedBy: string | null;
  tenantId: string | null;
  semanticState?: string | null;
}

export interface HostCustomization {
  title: string;
  color: string;
  icon: string;
  loglevel: string;
  maxcount: number;
  count: number;
}

export const DEFAULT_HOST_CUSTOMIZATION: HostCustomization = {
  title: 'Cloud Integration',
  color: '#2185d0',
  icon: 'default',
  loglevel: 'warn',
  maxcount: 20,
  count: 10,
};

export interface TenantContext {
  host: string;
  tenantId: string;
  cpiPlatform: 'cf' | 'neo';
  environmentTier: 'DEV' | 'QA' | 'PRD' | 'UNKNOWN';
  environmentColor: string;
  urlExtension: string;
  runtimePathExtension: string;
  activeArtifactId: string | null;
  activeArtifactType: 'IFlow' | 'Package' | 'Other';
  activeRawArtifactType: string | null;
  activePackageId: string | null;
  runtimeLocationId: string;
  runtimeLocations: RuntimeLocation[];
}

export function detectEnvironmentTier(hostname: string): {
  tier: 'DEV' | 'QA' | 'PRD' | 'UNKNOWN';
  color: string;
} {
  const lower = hostname.toLowerCase();

  // Priority 1: Production (Red) - Safety priority first
  if (
    !lower.includes('pre-prod') &&
    !lower.includes('preprod') &&
    (lower.includes('prod') ||
      lower.includes('prd') ||
      lower.includes('-p.') ||
      lower.includes('live') ||
      lower.includes('production'))
  ) {
    return { tier: 'PRD', color: '#ff453a' };
  }

  // Priority 2: QA / Test / Stage (Yellow)
  if (
    lower.includes('test') ||
    lower.includes('tst') ||
    lower.includes('qa') ||
    lower.includes('uat') ||
    lower.includes('stage') ||
    lower.includes('staging') ||
    lower.includes('quality') ||
    lower.includes('pre-prod') ||
    lower.includes('preprod') ||
    lower.includes('-t.') ||
    lower.includes('-q.')
  ) {
    return { tier: 'QA', color: '#ffd60a' };
  }

  // Priority 3: Dev / Sandbox / Trial (Green)
  if (
    lower.includes('dev') ||
    lower.includes('sandbox') ||
    lower.includes('trial') ||
    lower.includes('sbx') ||
    lower.includes('demo') ||
    lower.includes('poc') ||
    lower.includes('-d.')
  ) {
    return { tier: 'DEV', color: '#30d158' };
  }

  return { tier: 'UNKNOWN', color: '#0a84ff' };
}

export const CPI_ARTIFACT_PATTERNS: Array<{ regex: RegExp; type: 'IFlow' | 'Package' | 'Other' }> = [
  { regex: /\/integrationflows?\/([0-9a-zA-Z_\-.]+)/i, type: 'IFlow' },
  { regex: /\/odataservices?\/([0-9a-zA-Z_\-.]+)/i, type: 'Other' },
  { regex: /\/restapis?\/([0-9a-zA-Z_\-.]+)/i, type: 'Other' },
  { regex: /\/soapapis?\/([0-9a-zA-Z_\-.]+)/i, type: 'Other' },
  { regex: /\/apis?\/([0-9a-zA-Z_\-.]+)/i, type: 'Other' },
  { regex: /\/mcpservers?\/([0-9a-zA-Z_\-.]+)/i, type: 'Other' },
  { regex: /\/valuemappings?\/([0-9a-zA-Z_\-.]+)/i, type: 'Other' },
  { regex: /\/scriptcollections?\/([0-9a-zA-Z_\-.]+)/i, type: 'Other' },
  { regex: /\/messagemappings?\/([0-9a-zA-Z_\-.]+)/i, type: 'Other' },
  { regex: /IntegrationDesigntimeArtifacts\s*\(\s*Id\s*=\s*'([^']+)'/i, type: 'IFlow' },
  { regex: /(?:integrationFlow|artifacts)\/([^/?&#]+)/i, type: 'IFlow' },
  { regex: /\/contentpackages?\/([0-9a-zA-Z_\-.]+)/i, type: 'Package' },
  { regex: /\/packages?\/([0-9a-zA-Z_\-.]+)/i, type: 'Package' },
];

export function isValidArtifactIdentifier(candidate?: string | null): candidate is string {
  if (!candidate) return false;
  const trimmed = candidate.trim();
  if (!trimmed || trimmed.length > 200) return false;
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) return false;
  if (/[{}"'\s]/.test(trimmed)) return false;
  return true;
}

export function isMonitoringUrlPath(urlOrHash: string): boolean {
  return /\/(?:shell\/)?monitoring\//i.test(urlOrHash);
}

export function parseActiveArtifactFromUrl(urlOrHash: string): {
  id: string | null;
  type: 'IFlow' | 'Package' | 'Other';
} {
  if (!urlOrHash || isMonitoringUrlPath(urlOrHash)) return { id: null, type: 'Other' };

  for (const { regex, type } of CPI_ARTIFACT_PATTERNS) {
    const match = urlOrHash.match(regex);
    if (match?.[1]) {
      try {
        const decoded = decodeURIComponent(match[1]);
        if (isValidArtifactIdentifier(decoded)) {
          return { id: decoded, type };
        }
      } catch {
        // Ignore malformed percent-encoding
      }
    }
  }

  return { id: null, type: 'Other' };
}

export function extractArtifactFromDOM(artifactType?: string | null): string | null {
  if (typeof document === 'undefined') return null;

  if (artifactType === 'Package') {
    const pkgEl = document.querySelector('[id*=idObjectPageHeaderTitle-left-inner] > div > div > span');
    const txt = pkgEl?.textContent?.trim();
    if (txt) return txt;
  }

  const headerEls = document.querySelectorAll('.sapUxAPObjectPageHeaderTitleText');
  if (headerEls.length > 0) {
    const last = headerEls[headerEls.length - 1];
    const firstWord = last?.textContent?.trim().split(' ')[0];
    if (firstWord && firstWord.length > 2 && !firstWord.includes('Integration') && !firstWord.includes('Design')) {
      return firstWord;
    }
  }

  const fallbackSelectors = [
    '[id*="idObjectPageHeaderTitle-left-inner"] span',
    '[id*="ObjectPageHeaderTitle"] .sapMTitle',
    '#shell--toolHeader-title',
    '.cpi-subheader strong',
  ];

  for (const sel of fallbackSelectors) {
    const el = document.querySelector(sel);
    if (el?.textContent) {
      const text = el.textContent.trim().split(' ')[0];
      if (text && text.length > 2 && !text.includes('Integration') && !text.includes('Design')) {
        return text;
      }
    }
  }
  return null;
}

let selectedRuntimeLocationId = 'cloudintegration';
let runtimeLocationPickedByUser = false;
let cachedRuntimeLocations: RuntimeLocation[] = [];

export function setSelectedRuntimeLocation(locationId: string, userPicked = false): void {
  selectedRuntimeLocationId = locationId || 'cloudintegration';
  if (userPicked) {
    runtimeLocationPickedByUser = true;
  }
}

export function resetRuntimeLocationSelection(): void {
  selectedRuntimeLocationId = 'cloudintegration';
  runtimeLocationPickedByUser = false;
  cachedRuntimeLocations = [];
}

export function computeRuntimePathExtension(locationId: string): string {
  return locationId && locationId !== 'cloudintegration' ? `location/${encodeURIComponent(locationId)}/` : '';
}

export function getTenantContext(): TenantContext {
  const host = typeof window !== 'undefined' ? window.location.host : 'localhost';
  const { tier, color } = detectEnvironmentTier(host);

  const currentHref = typeof window !== 'undefined' ? window.location.href : '';
  const currentHash = typeof window !== 'undefined' ? window.location.hash : '';

  const detected = detectCpiArtifact(currentHref) || detectCpiArtifact(currentHash);
  let activeArtifactId: string | null = detected?.artifactId ?? null;
  let activeArtifactType: 'IFlow' | 'Package' | 'Other' = 'Other';
  const activeRawArtifactType: string | null = detected?.artifactType ?? null;

  if (detected?.artifactType === 'IFlow') {
    activeArtifactType = 'IFlow';
  } else if (detected?.artifactType === 'Package') {
    activeArtifactType = 'Package';
  }

  let activePackageId: string | null = detected?.packageId ?? null;

  if (!activeArtifactId && !isMonitoringUrlPath(currentHref) && !isMonitoringUrlPath(currentHash)) {
    let artifact = parseActiveArtifactFromUrl(currentHref);
    if (!artifact.id) {
      artifact = parseActiveArtifactFromUrl(currentHash);
    }
    if (!artifact.id && (currentHref.includes('/shell/design') || currentHash.includes('/shell/design'))) {
      const domId = extractArtifactFromDOM();
      if (domId && isValidArtifactIdentifier(domId)) {
        artifact = { id: domId, type: 'IFlow' };
      }
    }
    activeArtifactId = artifact.id;
    activeArtifactType = artifact.type;
  }

  if (!activePackageId) {
    const pkgMatch = `${currentHref} ${currentHash}`.match(/\/contentpackages?\/([0-9a-zA-Z_\-.]+)/i);
    if (pkgMatch?.[1]) {
      activePackageId = decodeURIComponent(pkgMatch[1]);
    }
  }

  const pathname = typeof window !== 'undefined' ? window.location.pathname : '';
  const cpiPlatform: 'cf' | 'neo' = /cfapps/i.test(host) ? 'cf' : 'neo';
  const urlExtension = pathname.startsWith('/itspaces') || pathname.includes('/itspaces/') ? 'itspaces/' : '';

  return {
    host,
    tenantId: host.split('.')[0] || 'tenant',
    cpiPlatform,
    environmentTier: tier,
    environmentColor: color,
    urlExtension,
    runtimePathExtension: computeRuntimePathExtension(selectedRuntimeLocationId),
    activeArtifactId,
    activeArtifactType,
    activeRawArtifactType,
    activePackageId,
    runtimeLocationId: selectedRuntimeLocationId,
    runtimeLocations: cachedRuntimeLocations,
  };
}

/**
 * Queries active runtime locations from SAP CPI Operations API (CF).
 * Automatically selects 'integrationcell' for API / MCP_Server unless user picked manually.
 */
export async function fetchRuntimeLocations(
  urlExtension = '',
  rawArtifactType: string | null = null
): Promise<RuntimeLocation[]> {
  const url = `/${urlExtension}Operations/com.sap.it.op.srv.web.cf.RuntimeLocationListCommand`;
  try {
    const xmlText = await CpiApiClient.fetch<string>(url, {
      headers: { Accept: 'application/xml, text/xml, */*' },
      urlExtension,
      timeoutMs: 10000,
    });
    if (!xmlText || typeof xmlText !== 'string') return cachedRuntimeLocations;

    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlText, 'text/xml');
    if (doc.querySelector('parsererror')) return cachedRuntimeLocations;

    const locNodes = Array.from(doc.querySelectorAll('runtimeLocations'));
    const parsed: RuntimeLocation[] = locNodes
      .map((node) => ({
        id: node.querySelector('id')?.textContent?.trim() || '',
        state: node.querySelector('state')?.textContent?.trim() || '',
        type: node.querySelector('type')?.textContent?.trim() || '',
        typeId: node.querySelector('typeId')?.textContent?.trim() || '',
      }))
      .filter((loc) => loc.id && loc.state.toUpperCase() === 'ACTIVE');

    if (parsed.length > 0) {
      cachedRuntimeLocations = parsed;
      if (!runtimeLocationPickedByUser) {
        const isApiType = rawArtifactType === 'API' || rawArtifactType === 'MCP_Server';
        const preferred = isApiType
          ? parsed.find((l) => l.id === 'integrationcell') || parsed.find((l) => l.id !== 'cloudintegration')
          : parsed.find((l) => l.id === 'cloudintegration');
        if (preferred) {
          selectedRuntimeLocationId = preferred.id;
        }
      }
    }
    return cachedRuntimeLocations;
  } catch (err) {
    logger.debug('[tenant] RuntimeLocationListCommand unavailable (may be Neo or offline):', err);
    return cachedRuntimeLocations;
  }
}

/**
 * Fetches deployment state and metadata for the active artifact on a runtime location.
 */
export async function fetchRuntimeArtifactInfo(
  symbolicName: string,
  locationId = 'cloudintegration',
  urlExtension = ''
): Promise<RuntimeArtifactInfo | null> {
  if (!symbolicName) return null;

  if (locationId === 'cloudintegration') {
    try {
      const url = `/${urlExtension}odata/api/v1/IntegrationRuntimeArtifacts('${encodeURIComponent(
        symbolicName.replace(/'/g, "''")
      )}')?$format=json`;
      const resp = await CpiApiClient.fetch<{ d?: Record<string, unknown> }>(url, { urlExtension });
      const d = resp?.d;
      if (!d) return null;
      return {
        id: String(d['Id'] || ''),
        symbolicName,
        name: String(d['Name'] || symbolicName),
        version: String(d['Version'] || ''),
        deployState: String(d['Status'] || 'UNKNOWN'),
        deployedOn: d['DeployedOn'] ? String(d['DeployedOn']) : null,
        deployedBy: d['DeployedBy'] ? String(d['DeployedBy']) : null,
        tenantId: d['TenantId'] ? String(d['TenantId']) : null,
      };
    } catch {
      return null;
    }
  }

  try {
    const url = `/${urlExtension}Operations/com.sap.it.op.tmn.commands.dashboard.webui.IntegrationComponentsListCommand?runtimeLocationId=${encodeURIComponent(
      locationId
    )}`;
    const xmlText = await CpiApiClient.fetch<string>(url, {
      headers: { Accept: 'application/xml, text/xml, */*' },
      urlExtension,
    });
    const doc = new DOMParser().parseFromString(String(xmlText), 'text/xml');
    const items = Array.from(doc.querySelectorAll('artifactInformations'));
    const match = items.find((item) => item.querySelector('symbolicName')?.textContent?.trim() === symbolicName);
    if (!match) return null;
    const textOf = (tag: string) => match.querySelector(tag)?.textContent?.trim() || null;
    return {
      id: textOf('id') || '',
      symbolicName,
      name: textOf('name') || symbolicName,
      version: textOf('version') || '',
      deployState: textOf('deployState') || 'UNKNOWN',
      deployedOn: textOf('deployedOn'),
      deployedBy: textOf('deployedBy'),
      tenantId: textOf('tenantId'),
      semanticState: textOf('semanticState'),
    };
  } catch {
    return null;
  }
}

/**
 * Fetches the active iFlow's BPMN sequence-flow topology from SAP CPI's workspace JSON API.
 * Used as primary deterministic source for Inline Trace edge mapping without needing ZIP extraction.
 */
export async function fetchIFlowTopologyFromWorkspace(
  packageId: string,
  flowId: string,
  urlExtension = ''
): Promise<BpmnTopology | null> {
  if (!packageId || !flowId) return null;
  try {
    const workspaces = await CpiApiClient.fetch<Array<{ id: string; technicalName: string }>>(
      `/${urlExtension}api/1.0/workspace/`,
      { urlExtension, timeoutMs: 8000 }
    );
    const ws = Array.isArray(workspaces)
      ? workspaces.find((w) => w.technicalName === packageId)
      : null;
    if (!ws?.id) return null;

    const artifacts = await CpiApiClient.fetch<Array<{ entityID: string; tooltip: string }>>(
      `/${urlExtension}api/1.0/workspace/${encodeURIComponent(ws.id)}/artifacts/`,
      { urlExtension, timeoutMs: 8000 }
    );
    const artifact = Array.isArray(artifacts) ? artifacts.find((a) => a.tooltip === flowId) : null;
    if (!artifact?.entityID) return null;

    const entityUrl = `/${urlExtension}api/1.0/workspace/${encodeURIComponent(ws.id)}/artifacts/${encodeURIComponent(
      artifact.entityID
    )}/entities/${encodeURIComponent(artifact.entityID)}/iflows/${encodeURIComponent(flowId)}`;

    const flowJson = await CpiApiClient.fetch<Record<string, unknown>>(entityUrl, {
      urlExtension,
      timeoutMs: 10000,
    });

    const topology: BpmnTopology = {
      sequenceFlows: new Map(),
      outgoingByNode: new Map(),
      incomingByNode: new Map(),
    };

    // Traverse workspace entity JSON looking for sequenceFlow definitions (sourceRef / targetRef)
    const visit = (node: unknown): void => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        node.forEach(visit);
        return;
      }
      const rec = node as Record<string, unknown>;
      const allAttrs = (rec['allAttributes'] as Record<string, { value?: string }> | undefined) ?? undefined;
      const id = String(rec['id'] || allAttrs?.['id']?.value || '');
      const sourceRef = String(
        rec['sourceRef'] || allAttrs?.['sourceRef']?.value || rec['source'] || ''
      );
      const targetRef = String(
        rec['targetRef'] || allAttrs?.['targetRef']?.value || rec['target'] || ''
      );
      const typeStr = String(rec['type'] || rec['displayName'] || rec['elementType'] || '').toLowerCase();

      if (id && sourceRef && targetRef && (typeStr.includes('sequence') || id.startsWith('SequenceFlow_'))) {
        const flow: BpmnSequenceFlow = { id, sourceRef, targetRef };
        topology.sequenceFlows.set(id, flow);
        if (!topology.outgoingByNode.has(sourceRef)) topology.outgoingByNode.set(sourceRef, []);
        topology.outgoingByNode.get(sourceRef)!.push(flow);
        if (!topology.incomingByNode.has(targetRef)) topology.incomingByNode.set(targetRef, []);
        topology.incomingByNode.get(targetRef)!.push(flow);
      }

      for (const val of Object.values(rec)) {
        if (val && typeof val === 'object') visit(val);
      }
    };

    visit(flowJson);
    return topology.sequenceFlows.size > 0 ? topology : null;
  } catch (err) {
    logger.debug('[tenant] Workspace iFlow topology fetch skipped:', err);
    return null;
  }
}

export async function getHostCustomization(host: string): Promise<HostCustomization> {
  const stored = await storageGet<Record<string, Partial<HostCustomization>>>('sync', [host]);
  const raw = stored[host];
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_HOST_CUSTOMIZATION };
  }
  return {
    title: typeof raw.title === 'string' && raw.title ? raw.title : DEFAULT_HOST_CUSTOMIZATION.title,
    color: typeof raw.color === 'string' && raw.color ? raw.color : DEFAULT_HOST_CUSTOMIZATION.color,
    icon: typeof raw.icon === 'string' && raw.icon ? raw.icon : DEFAULT_HOST_CUSTOMIZATION.icon,
    loglevel: typeof raw.loglevel === 'string' && raw.loglevel ? raw.loglevel : DEFAULT_HOST_CUSTOMIZATION.loglevel,
    maxcount: typeof raw.maxcount === 'number' ? raw.maxcount : DEFAULT_HOST_CUSTOMIZATION.maxcount,
    count: typeof raw.count === 'number' && raw.count > 0 ? raw.count : DEFAULT_HOST_CUSTOMIZATION.count,
  };
}

export async function saveHostCustomization(
  host: string,
  partial: Partial<HostCustomization>
): Promise<HostCustomization> {
  const current = await getHostCustomization(host);
  const next: HostCustomization = { ...current, ...partial };
  await storageSet('sync', { [host]: next });
  return next;
}
