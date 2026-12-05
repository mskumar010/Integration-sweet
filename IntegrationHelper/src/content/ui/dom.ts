/**
 * Safe Shadow DOM and SVG Element Builders.
 * Uses document.createElement / createElementNS and textContent exclusively
 * so untrusted API/URL/DOM strings can never inject HTML.
 */

import { ICONS } from './icons';

export type ChildInput = Node | string | number | null | undefined | false;

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Record<string, string | number | boolean | null | undefined>,
  ...children: ChildInput[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'className') {
        node.className = String(v);
      } else if (k === 'textContent') {
        node.textContent = String(v);
      } else if (v === true) {
        node.setAttribute(k, '');
      } else {
        node.setAttribute(k, String(v));
      }
    }
  }
  appendChildren(node, children);
  return node;
}

export function appendChildren(parent: Element | DocumentFragment, children: ChildInput[]): void {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (typeof child === 'string' || typeof child === 'number') {
      parent.appendChild(document.createTextNode(String(child)));
    } else {
      parent.appendChild(child);
    }
  }
}

export function clearAndAppend(parent: Element, ...children: ChildInput[]): void {
  parent.replaceChildren();
  appendChildren(parent, children);
}

/**
 * Renders a trusted static SVG icon from ICONS using DOMParser (image/svg+xml)
 * without touching innerHTML.
 */
export function createSvgIcon(
  iconKey: keyof typeof ICONS | string,
  size = 16,
  strokeWidth = 2,
  extraClass = ''
): SVGElement {
  const body = (ICONS as Record<string, string>)[iconKey] || '';
  const svgMarkup = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" class="ih-svg-icon ${extraClass}" aria-hidden="true">${body}</svg>`;
  try {
    const doc = new DOMParser().parseFromString(svgMarkup, 'image/svg+xml');
    const root = doc.documentElement;
    if (root && root.tagName.toLowerCase() === 'svg') {
      return document.importNode(root, true) as unknown as SVGElement;
    }
  } catch {
    // Fallback empty svg
  }
  const fallback = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  fallback.setAttribute('viewBox', '0 0 24 24');
  fallback.setAttribute('width', String(size));
  fallback.setAttribute('height', String(size));
  return fallback;
}

export function downloadTextFile(content: string, ext: string, filename: string): void {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${filename}.${ext === 'text' ? 'txt' : ext}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
