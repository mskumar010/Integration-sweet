/**
 * Host Branding Utilities (CPI Helper identify-tenant parity).
 * Resolves $iflow.name / $name document title tokens, generates SVG data-URL
 * colored tab favicons (without external icon requests), and updates theme-color meta.
 */

export const HOST_ICON_COLORS: Record<string, { label: string; hex: string }> = {
  default: { label: 'Default (SAP Favicon)', hex: '' },
  green: { label: 'Green (Dev / Sandbox)', hex: '#22c55e' },
  blue: { label: 'Blue (Integration)', hex: '#2563eb' },
  yellow: { label: 'Yellow (QA / Test)', hex: '#eab308' },
  orange: { label: 'Orange (Pre-Prod)', hex: '#f97316' },
  red: { label: 'Red (Production)', hex: '#ef4444' },
  purple: { label: 'Purple (Special)', hex: '#9333ea' },
};

export const HOST_COLOR_PRESETS = [
  { label: 'Blue', hex: '#2185d0' },
  { label: 'Green', hex: '#34c759' },
  { label: 'Yellow', hex: '#ffd60a' },
  { label: 'Orange', hex: '#f97316' },
  { label: 'Red', hex: '#ff453a' },
  { label: 'Purple', hex: '#8b5cf6' },
] as const;

export const CPI_TOP_MODE_OPTIONS = [
  { value: '300', label: '300 steps (Default)' },
  { value: '100', label: '100 steps (Fast)' },
  { value: '500', label: '500 steps' },
  { value: '1000', label: '1000 steps (Page size)' },
  { value: '5000', label: '5000 steps (Max)' },
] as const;

/** Derives a human-readable SAP app name from the current pathname (CPI Helper getAppName parity). */
export function deriveAppNameFromPath(pathname: string): string {
  try {
    const decoded = decodeURIComponent(pathname || '');
    const parts = decoded
      .split('/')
      .filter((part) => part && part !== 'shell' && part !== 'itspaces' && !part.startsWith('{'))
      .map((part) => {
        const spaced = part.replace(/([a-z0-9])([A-Z])/g, '$1 $2');
        return spaced.charAt(0).toUpperCase() + spaced.slice(1);
      });
    return parts.length > 0 ? parts.join(' / ') : 'Cloud Integration';
  } catch {
    return 'Cloud Integration';
  }
}

/**
 * Resolves host title customization patterns supporting both `$iflow.name` and `$name`.
 */
export function resolveHostDocumentTitle(
  pattern: string,
  opts: { activeArtifactId?: string | null; pathname: string; baseTitle?: string }
): string {
  const appOrArtifact = opts.activeArtifactId || deriveAppNameFromPath(opts.pathname);
  const resolved = pattern
    .replace(/\$iflow\.name/gi, appOrArtifact)
    .replace(/\$name/gi, appOrArtifact)
    .trim();
  if (!resolved) return opts.baseTitle || 'Cloud Integration';
  return resolved.slice(0, 120);
}

/** Builds a clean MV3 CSP-safe SVG data URL favicon for the chosen color preset. */
export function buildColoredFaviconDataUrl(iconKey: string): string | null {
  const preset = HOST_ICON_COLORS[iconKey];
  const hex = preset?.hex || (/^#[0-9a-f]{6}$/i.test(iconKey) ? iconKey : '');
  if (!hex) return null;

  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">',
    `<rect x="2" y="2" width="28" height="28" rx="7" fill="${hex}"/>`,
    '<path d="M9 12h14v3H9zm0 5h10v3H9z" fill="#ffffff"/>',
    '</svg>',
  ].join('');
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

export function applyTabFavicon(iconKey: string, doc: Document = document): void {
  const existingCustom = doc.querySelector<HTMLLinkElement>('link[data-ih-favicon="true"]');
  const dataUrl = buildColoredFaviconDataUrl(iconKey);
  if (!dataUrl) {
    existingCustom?.remove();
    return;
  }

  let link = existingCustom || doc.querySelector<HTMLLinkElement>("link[rel*='icon']");
  if (!link) {
    link = doc.createElement('link');
    doc.head?.appendChild(link);
  }
  link.rel = 'icon';
  link.type = 'image/svg+xml';
  link.setAttribute('data-ih-favicon', 'true');
  link.href = dataUrl;
}

export function applyThemeColorMeta(color: string, doc: Document = document): void {
  if (!color) return;
  let meta = doc.querySelector<HTMLMetaElement>("meta[name='theme-color']");
  if (!meta) {
    meta = doc.createElement('meta');
    meta.name = 'theme-color';
    doc.head?.appendChild(meta);
  }
  meta.content = color;
}
