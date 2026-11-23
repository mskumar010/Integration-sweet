/**
 * CPI Tenant & Environment Detection.
 * Extracts active tenant hostname, environment tier (DEV, QA, PRD),
 * active package, and active integration artifact from location hash, href, and DOM.
 * Follows CPI-Helper battle-tested artifact routing patterns.
 */

import { detectCpiArtifact } from '../../common/urlMatcher';

export interface TenantContext {
  host: string;
  tenantId: string;
  environmentTier: 'DEV' | 'QA' | 'PRD' | 'UNKNOWN';
  environmentColor: string;
  urlExtension: string;
  runtimePathExtension: string;
  activeArtifactId: string | null;
  activeArtifactType: 'IFlow' | 'Package' | 'Other';
  activePackageId: string | null;
  runtimeLocationId?: string;
}

export function detectEnvironmentTier(hostname: string): { tier: 'DEV' | 'QA' | 'PRD' | 'UNKNOWN'; color: string } {
  const lower = hostname.toLowerCase();

  // Priority 1: Production (Red) - Safety priority first
  // Note: 'pre-prod' / 'preprod' is an explicit QA/staging keyword and excluded from PRD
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

  // Priority 2: Quality Assurance / Testing / Stage (Yellow/Amber)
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

  // Priority 3: Development / Sandbox / Trial (Green)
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

  // Fallback: Unknown (Accent Blue)
  return { tier: 'UNKNOWN', color: '#0a84ff' };
}

/**
 * CPI Artifact URI patterns supported across Neo, Cloud Foundry, and Modern Suite.
 */
export const CPI_ARTIFACT_PATTERNS: Array<{ regex: RegExp; type: 'IFlow' | 'Package' | 'Other' }> = [
  // Integration Flows (supports both /integrationflows/ and /integrationflow/)
  { regex: /\/integrationflows?\/([0-9a-zA-Z_\-.]+)/i, type: 'IFlow' },
  { regex: /\/odataservices?\/([0-9a-zA-Z_\-.]+)/i, type: 'Other' },
  { regex: /\/restapis?\/([0-9a-zA-Z_\-.]+)/i, type: 'Other' },
  { regex: /\/soapapis?\/([0-9a-zA-Z_\-.]+)/i, type: 'Other' },
  { regex: /\/apis?\/([0-9a-zA-Z_\-.]+)/i, type: 'Other' },
  { regex: /\/mcpservers?\/([0-9a-zA-Z_\-.]+)/i, type: 'Other' },
  { regex: /\/valuemappings?\/([0-9a-zA-Z_\-.]+)/i, type: 'Other' },
  { regex: /\/scriptcollections?\/([0-9a-zA-Z_\-.]+)/i, type: 'Other' },
  { regex: /\/messagemappings?\/([0-9a-zA-Z_\-.]+)/i, type: 'Other' },
  // OData Designtime Artifacts
  { regex: /IntegrationDesigntimeArtifacts\s*\(\s*Id\s*=\s*'([^']+)'/i, type: 'IFlow' },
  // Generic artifacts path
  { regex: /(?:integrationFlow|artifacts)\/([^/?&#]+)/i, type: 'IFlow' },
  // Packages
  { regex: /\/contentpackages?\/([0-9a-zA-Z_\-.]+)/i, type: 'Package' },
  { regex: /\/packages?\/([0-9a-zA-Z_\-.]+)/i, type: 'Package' },
];

/**
 * Extracts artifact from URL hash or href using CPI patterns.
 */
export function parseActiveArtifactFromUrl(urlOrHash: string): { id: string | null; type: 'IFlow' | 'Package' | 'Other' } {
  if (!urlOrHash) return { id: null, type: 'Other' };

  for (const { regex, type } of CPI_ARTIFACT_PATTERNS) {
    const match = urlOrHash.match(regex);
    if (match && match[1]) {
      return { id: decodeURIComponent(match[1]), type };
    }
  }

  return { id: null, type: 'Other' };
}

/**
 * Fallback: extracts active artifact title from SAP UI5 DOM headers.
 */
export function extractArtifactFromDOM(): string | null {
  if (typeof document === 'undefined') return null;

  const selectors = [
    '.sapUxAPObjectPageHeaderTitleText',
    '[id*="idObjectPageHeaderTitle-left-inner"] span',
    '[id*="ObjectPageHeaderTitle"] .sapMTitle',
    '#shell--toolHeader-title',
    '.cpi-subheader strong',
  ];

  for (const sel of selectors) {
    const el = document.querySelector(sel);
    if (el && el.textContent) {
      const text = el.textContent.trim().split(' ')[0];
      if (text && text.length > 2 && !text.includes('Integration') && !text.includes('Design')) {
        return text;
      }
    }
  }
  return null;
}

export function getTenantContext(): TenantContext {
  const host = typeof window !== 'undefined' ? window.location.host : 'localhost';
  const { tier, color } = detectEnvironmentTier(host);

  const currentHref = typeof window !== 'undefined' ? window.location.href : '';
  const currentHash = typeof window !== 'undefined' ? window.location.hash : '';

  // 1. Detect artifact and package context using detectCpiArtifact
  const detected = detectCpiArtifact(currentHref) || detectCpiArtifact(currentHash);
  let activeArtifactId: string | null = detected?.artifactId ?? null;
  let activeArtifactType: 'IFlow' | 'Package' | 'Other' = 'Other';
  if (detected?.artifactType === 'IFlow') {
    activeArtifactType = 'IFlow';
  } else if (detected?.artifactType === 'Package') {
    activeArtifactType = 'Package';
  } else if (detected) {
    activeArtifactType = 'Other';
  }

  let activePackageId: string | null = detected?.packageId ?? null;

  // 2. Fallback to parseActiveArtifactFromUrl if detectCpiArtifact returned null
  if (!activeArtifactId) {
    let artifact = parseActiveArtifactFromUrl(currentHref);
    if (!artifact.id) {
      artifact = parseActiveArtifactFromUrl(currentHash);
    }
    if (!artifact.id) {
      const domId = extractArtifactFromDOM();
      if (domId) {
        artifact = { id: domId, type: 'IFlow' };
      }
    }
    activeArtifactId = artifact.id;
    activeArtifactType = artifact.type;
  }

  // 3. Fallback for activePackageId if not already captured
  if (!activePackageId) {
    const pkgMatch = (currentHref + ' ' + currentHash).match(/\/contentpackages?\/([0-9a-zA-Z_\-.]+)/i);
    if (pkgMatch && pkgMatch[1]) {
      activePackageId = decodeURIComponent(pkgMatch[1]);
    }
  }

  // Check URL prefix for Cloud Foundry vs Neo
  let urlExtension = '';
  const pathname = typeof window !== 'undefined' ? window.location.pathname : '';
  if (pathname.includes('/itspaces/')) {
    urlExtension = 'itspaces/';
  }

  return {
    host,
    tenantId: host.split('.')[0] || 'tenant',
    environmentTier: tier,
    environmentColor: color,
    urlExtension,
    runtimePathExtension: '',
    activeArtifactId,
    activeArtifactType,
    activePackageId,
  };
}
