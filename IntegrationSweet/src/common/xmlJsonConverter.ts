/**
 * Pure Bidirectional XML <-> JSON Converter & Formatter.
 * Browser-native (DOMParser + JSON) reusing lossless formatter.ts helpers.
 * Deterministic representation:
 * - XML attributes map to `@attrName`
 * - Mixed text content maps to `#text` (scalar text-only elements unwrap to strings)
 * - Repeated sibling tags group into arrays
 */

import { formatJson, formatXml } from './formatter';

export interface ConvertOptions {
  pretty?: boolean;
  indentSize?: number;
  rootName?: string;
}

const DEFAULT_INDENT = 2;

function escapeXmlText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeXmlAttr(value: string): string {
  return escapeXmlText(value).replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function sanitizeTagName(name: string): string {
  const cleaned = name.replace(/[^\w:.-]/g, '_');
  if (!cleaned || /^[^A-Za-z_:]/.test(cleaned)) {
    return `n_${cleaned || 'item'}`;
  }
  return cleaned;
}

export function parseXmlDocument(xml: string): Document {
  if (typeof DOMParser === 'undefined') {
    throw new Error('DOMParser is unavailable in this environment.');
  }
  const trimmed = String(xml ?? '').trim();
  if (!trimmed) {
    throw new Error('XML input is empty.');
  }
  const doc = new DOMParser().parseFromString(trimmed, 'application/xml');
  const parserError = doc.getElementsByTagName('parsererror')[0];
  if (parserError) {
    const detail = (parserError.textContent || 'Malformed XML').replace(/\s+/g, ' ').trim();
    throw new Error(detail);
  }
  if (!doc.documentElement) {
    throw new Error('XML has no root element.');
  }
  return doc;
}

function elementToValue(el: Element): unknown {
  const obj: Record<string, unknown> = {};
  let hasAttrs = false;

  for (const attr of Array.from(el.attributes)) {
    obj[`@${attr.name}`] = attr.value;
    hasAttrs = true;
  }

  let hasChildElements = false;
  const textParts: string[] = [];

  for (const child of Array.from(el.childNodes)) {
    if (child.nodeType === 1) {
      hasChildElements = true;
      const childEl = child as Element;
      const childKey = childEl.nodeName;
      const childVal = elementToValue(childEl);
      if (Object.prototype.hasOwnProperty.call(obj, childKey)) {
        const existing = obj[childKey];
        if (Array.isArray(existing)) {
          existing.push(childVal);
        } else {
          obj[childKey] = [existing, childVal];
        }
      } else {
        obj[childKey] = childVal;
      }
    } else if (child.nodeType === 3 || child.nodeType === 4) {
      const val = child.nodeValue ?? '';
      if (val.trim().length > 0) {
        textParts.push(val.trim());
      }
    }
  }

  const combinedText = textParts.join(' ');
  if (!hasAttrs && !hasChildElements) {
    return combinedText;
  }
  if (combinedText.length > 0) {
    obj['#text'] = combinedText;
  }
  return obj;
}

export function xmlToJson(xml: string, options: ConvertOptions = {}): string {
  const { pretty = true, indentSize = DEFAULT_INDENT } = options;
  const doc = parseXmlDocument(xml);
  const root = doc.documentElement;
  const payload = { [root.nodeName]: elementToValue(root) };
  const rawJson = JSON.stringify(payload);
  return pretty ? formatJson(rawJson, indentSize) : rawJson;
}

function valueToXmlNodes(tagName: string, value: unknown): string {
  const safeTag = sanitizeTagName(tagName);

  if (Array.isArray(value)) {
    return value.map((item) => valueToXmlNodes(safeTag, item)).join('');
  }

  if (value === null || value === undefined || value === '') {
    return `<${safeTag}/>`;
  }

  if (typeof value !== 'object') {
    return `<${safeTag}>${escapeXmlText(String(value))}</${safeTag}>`;
  }

  const record = value as Record<string, unknown>;
  const attrs: string[] = [];
  const children: string[] = [];
  let textVal = '';

  for (const [key, val] of Object.entries(record)) {
    if (key.startsWith('@') && key.length > 1) {
      if (val !== undefined && val !== null) {
        attrs.push(`${sanitizeTagName(key.slice(1))}="${escapeXmlAttr(String(val))}"`);
      }
    } else if (key === '#text') {
      if (val !== undefined && val !== null) {
        textVal = escapeXmlText(String(val));
      }
    } else {
      children.push(valueToXmlNodes(key, val));
    }
  }

  const attrStr = attrs.length > 0 ? ` ${attrs.join(' ')}` : '';
  const inner = `${textVal}${children.join('')}`;
  return inner.length === 0 ? `<${safeTag}${attrStr}/>` : `<${safeTag}${attrStr}>${inner}</${safeTag}>`;
}

export function jsonToXml(json: string, options: ConvertOptions = {}): string {
  const { pretty = true, indentSize = DEFAULT_INDENT, rootName = 'root' } = options;
  const trimmed = String(json ?? '').trim();
  if (!trimmed) {
    throw new Error('JSON input is empty.');
  }

  const parsed = JSON.parse(trimmed) as unknown;
  let bodyXml = '';

  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const entries = Object.entries(parsed as Record<string, unknown>);
    const single = entries[0];
    if (entries.length === 1 && single && !single[0].startsWith('@') && single[0] !== '#text') {
      bodyXml = Array.isArray(single[1])
        ? `<${sanitizeTagName(rootName)}>${valueToXmlNodes(single[0], single[1])}</${sanitizeTagName(rootName)}>`
        : valueToXmlNodes(single[0], single[1]);
    } else {
      bodyXml = valueToXmlNodes(rootName, parsed);
    }
  } else {
    bodyXml = valueToXmlNodes(rootName, parsed);
  }

  const fullXml = `<?xml version="1.0" encoding="UTF-8"?>${bodyXml}`;
  return pretty ? formatXml(fullXml, indentSize) : fullXml;
}

export function formatXmlPayload(xml: string, pretty = true, indentSize = DEFAULT_INDENT): string {
  parseXmlDocument(xml);
  if (pretty) {
    return formatXml(xml.trim(), indentSize);
  }
  return xml
    .trim()
    .replace(/>\s+</g, '><')
    .replace(/\r?\n\s*/g, '');
}

export function formatJsonPayload(json: string, pretty = true, indentSize = DEFAULT_INDENT): string {
  const trimmed = String(json ?? '').trim();
  if (!trimmed) {
    throw new Error('JSON input is empty.');
  }
  const parsed = JSON.parse(trimmed);
  const compact = JSON.stringify(parsed);
  return pretty ? formatJson(compact, indentSize) : compact;
}
