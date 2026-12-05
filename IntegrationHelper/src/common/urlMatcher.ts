/**
 * SAP Cloud Integration / Integration Suite URL matching and artifact routing.
 * Ported and strictly typed from CPI-Helper and Dark-CPI.
 */

export interface ArtifactInfo {
  artifactType: string;
  artifactId: string;
  packageId?: string;
}

export interface ContentScriptConfig {
  matches: string[];
  include_globs?: string[];
  exclude_globs?: string[];
}

export const DEFAULT_CPI_CONFIG: ContentScriptConfig = {
  matches: ['https://*.hana.ondemand.com/*', 'https://*.platform.sapcloud.cn/*'],
  include_globs: [
    'https://*.hana.ondemand.com/itspaces',
    'https://*.hana.ondemand.com/itspaces/*',
    'https://*.hana.ondemand.com/shell',
    'https://*.hana.ondemand.com/shell/*',
    'https://*.platform.sapcloud.cn/itspaces',
    'https://*.platform.sapcloud.cn/itspaces/*',
    'https://*.platform.sapcloud.cn/shell',
    'https://*.platform.sapcloud.cn/shell/*',
    'https://*.integrationsuite*.hana.ondemand.com/*',
    'https://*.integrationsuite*.platform.sapcloud.cn/*',
    'https://*-tmn.hci.*.hana.ondemand.com/*',
  ],
  exclude_globs: [],
};

/**
 * Converts a Chrome extension glob string to a regular expression.
 * '*' matches 0 or more characters; '?' matches exactly 1 character.
 */
export function globToRegExp(glob: string): RegExp {
  const escaped = glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`);
}

/**
 * Evaluates whether a URL matches a Chrome match pattern.
 * Format: scheme://host/path
 */
export function matchesPattern(pattern: string, url: string): boolean {
  try {
    const match = pattern.match(/^(\*|https?):\/\/([^/]+)(\/.*)$/);
    if (!match) return false;

    const [, scheme, host, pathPattern] = match;
    if (!scheme || !host || !pathPattern) return false;

    const parsed = new URL(url);

    if (scheme !== '*' && parsed.protocol !== `${scheme}:`) {
      return false;
    }

    if (host !== '*') {
      if (host.startsWith('*.')) {
        const domainSuffix = host.slice(2);
        const matchesSub = parsed.hostname === domainSuffix || parsed.hostname.endsWith(`.${domainSuffix}`);
        if (!matchesSub) return false;
      } else if (parsed.hostname !== host) {
        return false;
      }
    }

    const pathRegex = globToRegExp(pathPattern);
    return pathRegex.test(parsed.pathname + parsed.search);
  } catch {
    return false;
  }
}

/**
 * Determines whether the given URL matches the content script injection criteria
 * according to Chrome's matches, include_globs, and exclude_globs rules.
 */
export function isCpiInjectedUrl(
  url: string,
  config: ContentScriptConfig = DEFAULT_CPI_CONFIG
): boolean {
  if (!url || typeof url !== 'string') return false;

  const withoutHash = url.split('#')[0] ?? '';

  const inMatches = config.matches.some((pattern) => matchesPattern(pattern, withoutHash));
  if (!inMatches) return false;

  const inGlobs =
    !config.include_globs ||
    config.include_globs.length === 0 ||
    config.include_globs.some((glob) => globToRegExp(glob).test(withoutHash));

  if (!inGlobs) return false;

  const isExcluded =
    Boolean(config.exclude_globs?.length) &&
    Boolean(config.exclude_globs?.some((glob) => globToRegExp(glob).test(withoutHash)));

  return !isExcluded;
}

const CPI_COLLECTION_URI_REGEX = /\/contentpackage\/(?<artifactId>[0-9a-zA-Z_\-.]+)/;

const CPI_ARTIFACT_URI_REGEX: [RegExp, string][] = [
  [/\/integrationflows?\/(?<artifactId>[0-9a-zA-Z_\-.]+)/, 'IFlow'],
  [/\/odataservices?\/(?<artifactId>[0-9a-zA-Z_\-.]+)/, 'ODATA_API'],
  [/\/restapis?\/(?<artifactId>[0-9a-zA-Z_\-.]+)/, 'REST_API'],
  [/\/soapapis?\/(?<artifactId>[0-9a-zA-Z_\-.]+)/, 'SOAP_API'],
  [/\/apis?\/(?<artifactId>[0-9a-zA-Z_\-.]+)/, 'API'],
  [/\/mcpservers?\/(?<artifactId>[0-9a-zA-Z_\-.]+)/, 'MCP_Server'],
  [/\/valuemappings?\/(?<artifactId>[0-9a-zA-Z_\-.]+)/, 'Value_Mapping'],
  [/\/scriptcollections?\/(?<artifactId>[0-9a-zA-Z_\-.]+)/, 'Script_Collection'],
  [/\/messagemappings?\/(?<artifactId>[0-9a-zA-Z_\-.]+)/, 'Message_Mapping'],
  [/\/resources\/mapping\/(?<artifactId>[0-9a-zA-Z_\-.]+\.mmap)/, 'M_Mapping'],
  [/\/resources\/mapping\/(?<artifactId>[0-9a-zA-Z_\-.]+\.opmap)/, 'Operation_Mapping'],
  [/\/resources\/script\/(?<artifactId>[0-9a-zA-Z_\-.]+)/, 'Script'],
  [/\/resources\/mapping\/(?<artifactId>[0-9a-zA-Z_\-.]+\.xslt)/, 'XSLT'],
  [/\/contentpackage\/(?<artifactId>[0-9a-zA-Z_\-.]+)\/?(\?.*)?$/, 'Package'],
];

/**
 * Detects the SAP CPI artifact type and IDs from an integration suite URL.
 */
export function detectCpiArtifact(url: string): ArtifactInfo | null {
  if (!url) return null;
  if (/\/(?:shell\/)?monitoring\//i.test(url)) return null;

  for (const [regex, artifactType] of CPI_ARTIFACT_URI_REGEX) {
    const match = url.match(regex);
    if (match?.groups?.['artifactId']) {
      let packageId: string | undefined;
      const pkgMatch = url.match(CPI_COLLECTION_URI_REGEX);
      if (pkgMatch?.groups?.['artifactId']) {
        packageId = pkgMatch.groups['artifactId'];
      }
      return {
        artifactType,
        artifactId: match.groups['artifactId'],
        ...(packageId ? { packageId } : {}),
      };
    }
  }

  return null;
}
