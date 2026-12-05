/**
 * Shadow DOM Stylesheet Loader.
 * Attaches pre-minified extension CSS via chrome.runtime.getURL (<link rel="stylesheet">)
 * to keep content/index.js under the 50 KB gzip budget without global CSS leaks.
 */

import { getExtensionUrl } from '../../platform/chromeAdapter';

export type ShadowCssFile = 'drawer.css' | 'traceModal.css';

export function attachShadowStylesheet(shadow: ShadowRoot, filename: ShadowCssFile): void {
  const url = getExtensionUrl(`content/${filename}`);
  if (!url) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = url;
  shadow.appendChild(link);
}
