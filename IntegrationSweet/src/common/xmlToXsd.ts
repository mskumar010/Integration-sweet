/**
 * Pure XML-to-XSD schema generator for SAP CPI Message Mappings.
 * Merges multiple instances of repeating elements, infers XML Schema types,
 * and supports russian-doll and venetian-blind designs.
 * Ported from CPI-Helper common/xml-to-xsd.js.
 */

import { tokenizeXml } from './formatter';

export type XsdDesign = 'russian-doll' | 'venetian-blind';

export interface XmlToXsdOptions {
  design?: XsdDesign;
  inferTypes?: boolean;
  allOptional?: boolean;
}

export interface XmlToXsdResult {
  xsd: string;
  rootName: string;
  warnings: string[];
}

interface ParsedXmlAttr {
  prefix: string;
  local: string;
  ns: string;
  value: string;
}

interface ParsedXmlElement {
  prefix: string;
  local: string;
  ns: string;
  qname: string;
  attributes: ParsedXmlAttr[];
  children: ParsedXmlElement[];
  text: string;
}

interface ValueState {
  type: string | null;
  empty: boolean;
  nonEmpty: boolean;
}

interface MergedElementModel {
  name: string;
  ns: string;
  prefix: string;
  instances: number;
  attributes: Map<string, { count: number; state: ValueState }>;
  children: Map<string, MergedElementModel>;
  order: string[];
  counts: Map<string, { min: number; max: number }>;
  runs: Set<string>;
  interleaved: boolean;
  text: ValueState;
  hasText: boolean;
  nillable: boolean;
}

const XSD_NS = 'http://www.w3.org/2001/XMLSchema';
const XSI_NS = 'http://www.w3.org/2001/XMLSchema-instance';
const KEY_SEP = '\u0001';
const RUN_SEP = '\u0002';

const NUMBER_RANK: Record<string, number> = {
  int: 1,
  long: 2,
  integer: 3,
  decimal: 4,
  double: 5,
};

const TZ_RE = '(?:Z|[+-](?:0\\d|1[0-3]):[0-5]\\d|[+-]14:00)?';
const DATE_RE = '\\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\\d|3[01])';
const TIME_RE = '(?:[01]\\d|2[0-3]):[0-5]\\d:[0-5]\\d(?:\\.\\d+)?';

function decodeEntities(text: string): string {
  if (!text.includes('&')) return text;
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);/g, (match, entity: string) => {
    if (entity[0] === '#') {
      const code = entity[1] === 'x' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    const named: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
    return named[entity] ?? match;
  });
}

export function parseXmlTree(source: string): ParsedXmlElement {
  const rootScope: Record<string, string> = Object.create(null);
  rootScope['xml'] = 'http://www.w3.org/XML/1998/namespace';
  const rootDoc: { children: ParsedXmlElement[] } = { children: [] };
  const stack: Array<{ element: ParsedXmlElement | { children: ParsedXmlElement[] }; scope: Record<string, string> }> = [
    { element: rootDoc, scope: rootScope },
  ];

  for (const token of tokenizeXml(String(source ?? ''))) {
    const top = stack[stack.length - 1]!;
    switch (token.type) {
      case 'text': {
        if (top.element === rootDoc) {
          if (token.value.trim()) throw new Error('Text outside of the root element');
        } else {
          (top.element as ParsedXmlElement).text += decodeEntities(token.value);
        }
        break;
      }
      case 'cdata': {
        if (top.element !== rootDoc) {
          (top.element as ParsedXmlElement).text += token.value.slice(
            9,
            token.value.endsWith(']]>') ? -3 : undefined
          );
        }
        break;
      }
      case 'open':
      case 'selfclose': {
        if (top.element === rootDoc && rootDoc.children.length > 0) {
          throw new Error('The XML has more than one root element');
        }
        const body = token.value.replace(/^</, '').replace(/\s*\/?\s*>$/, '');
        const qname = body.match(/^[^\s/>]+/)?.[0];
        if (!qname) throw new Error('Element without a name');
        const scope: Record<string, string> = Object.assign(Object.create(top.scope), {});
        const rawAttributes: Array<{ name: string; value: string }> = [];
        const attrPattern = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
        let match: RegExpExecArray | null;
        while ((match = attrPattern.exec(body.slice(qname.length))) !== null) {
          const name = match[1]!;
          const value = decodeEntities(match[2] ?? match[3] ?? '');
          if (name === 'xmlns') scope[''] = value;
          else if (name.startsWith('xmlns:')) scope[name.slice(6)] = value;
          else rawAttributes.push({ name, value });
        }
        const resolve = (name: string, isAttr: boolean) => {
          const colon = name.indexOf(':');
          const prefix = colon === -1 ? '' : name.slice(0, colon);
          const local = colon === -1 ? name : name.slice(colon + 1);
          if (!prefix) return { prefix, local, ns: isAttr ? '' : scope[''] || '' };
          if (!(prefix in scope)) {
            throw new Error(`Namespace prefix "${prefix}" is not declared (${name})`);
          }
          return { prefix, local, ns: scope[prefix]! };
        };
        const element: ParsedXmlElement = {
          ...resolve(qname, false),
          qname,
          attributes: rawAttributes.map((a) => ({ ...resolve(a.name, true), value: a.value })),
          children: [],
          text: '',
        };
        top.element.children.push(element);
        if (token.type === 'open') stack.push({ element, scope });
        break;
      }
      case 'close': {
        const name = token.value.slice(2, -1).trim();
        if (top.element === rootDoc) {
          throw new Error(`Closing tag </${name}> without an opening tag`);
        }
        const curr = top.element as ParsedXmlElement;
        if (curr.qname !== name) {
          throw new Error(`Closing tag </${name}> does not match <${curr.qname}>`);
        }
        stack.pop();
        break;
      }
    }
  }

  if (stack.length > 1) {
    const unclosed = stack[stack.length - 1]!.element as ParsedXmlElement;
    throw new Error(`Missing closing tag </${unclosed.qname}>`);
  }
  if (!rootDoc.children.length) {
    throw new Error('No root element found');
  }
  return rootDoc.children[0]!;
}

export function classifyXsdValue(value: string): string {
  if (value === 'true' || value === 'false') return 'boolean';
  if (/^-?(?:0|[1-9]\d*)$/.test(value)) {
    const num = BigInt(value);
    if (num >= -2147483648n && num <= 2147483647n) return 'int';
    if (num >= -9223372036854775808n && num <= 9223372036854775807n) return 'long';
    return 'integer';
  }
  if (/^-?(?:(?:0|[1-9]\d*)\.\d+|\.\d+)$/.test(value)) return 'decimal';
  if (/^-?(?:(?:0|[1-9]\d*)(?:\.\d+)?|\.\d+)[eE][+-]?\d+$/.test(value)) return 'double';
  if (new RegExp(`^${DATE_RE}${TZ_RE}$`).test(value)) return 'date';
  if (new RegExp(`^${DATE_RE}T${TIME_RE}${TZ_RE}$`).test(value)) return 'dateTime';
  if (new RegExp(`^${TIME_RE}${TZ_RE}$`).test(value)) return 'time';
  return 'string';
}

function unifyTypes(a: string | null, b: string): string {
  if (a === null) return b;
  if (a === b) return a;
  const ra = NUMBER_RANK[a];
  const rb = NUMBER_RANK[b];
  if (ra && rb) return ra > rb ? a : b;
  return 'string';
}

function newValueState(): ValueState {
  return { type: null, empty: false, nonEmpty: false };
}

function addValue(state: ValueState, rawValue: string): void {
  const value = rawValue.trim();
  if (!value) {
    state.empty = true;
    return;
  }
  state.nonEmpty = true;
  state.type = unifyTypes(state.type, classifyXsdValue(value));
}

function valueType(state: ValueState, inferTypes: boolean): string {
  if (!inferTypes || !state.nonEmpty || state.empty) return 'xs:string';
  return `xs:${state.type}`;
}

function newModel(element: ParsedXmlElement): MergedElementModel {
  return {
    name: element.local,
    ns: element.ns,
    prefix: element.prefix,
    instances: 0,
    attributes: new Map(),
    children: new Map(),
    order: [],
    counts: new Map(),
    runs: new Set(),
    interleaved: false,
    text: newValueState(),
    hasText: false,
    nillable: false,
  };
}

function collectModel(
  model: MergedElementModel,
  element: ParsedXmlElement,
  warnings: Set<string>
): void {
  model.instances++;
  let isNil = false;
  for (const attr of element.attributes) {
    if (attr.ns === XSI_NS) {
      if (attr.local === 'nil') isNil = ['true', '1'].includes(attr.value.trim());
      else if (attr.local === 'type') {
        warnings.add(`xsi:type on <${element.local}> is ignored; schema describes declared structure only.`);
      }
    } else if (attr.prefix) {
      warnings.add(`Attribute ${attr.prefix}:${attr.local} skipped (namespaced attributes unsupported).`);
    } else {
      let entry = model.attributes.get(attr.local);
      if (!entry) {
        entry = { count: 0, state: newValueState() };
        model.attributes.set(attr.local, entry);
      }
      entry.count++;
      addValue(entry.state, attr.value);
    }
  }
  if (isNil) model.nillable = true;

  const counts = new Map<string, number>();
  const runs: string[] = [];
  let prevKey: string | null = null;
  for (const child of element.children) {
    const key = child.ns + KEY_SEP + child.local;
    const nextCount = (counts.get(key) ?? 0) + 1;
    counts.set(key, nextCount);
    if (key !== prevKey) {
      if (nextCount > 1) model.interleaved = true;
      runs.push(key);
      prevKey = key;
    }
    let childModel = model.children.get(key);
    if (!childModel) {
      childModel = newModel(child);
      model.children.set(key, childModel);
    }
    collectModel(childModel, child, warnings);
  }

  let lastIndex = -1;
  for (const key of runs) {
    let index = model.order.indexOf(key);
    if (index === -1) {
      index = lastIndex + 1;
      model.order.splice(index, 0, key);
    }
    lastIndex = index;
  }
  for (const [key, count] of counts) {
    const entry = model.counts.get(key);
    if (!entry) {
      model.counts.set(key, { min: model.instances > 1 ? 0 : count, max: count });
    } else {
      entry.min = Math.min(entry.min, count);
      entry.max = Math.max(entry.max, count);
    }
  }
  for (const [key, entry] of model.counts) {
    if (!counts.has(key)) entry.min = 0;
  }
  if (runs.length) model.runs.add(runs.join(RUN_SEP));

  const text = element.text.trim();
  if (element.children.length) {
    if (text) model.hasText = true;
  } else if (!isNil) {
    addValue(model.text, text);
  }
}

function sequenceFits(model: MergedElementModel): boolean {
  if (model.interleaved) return false;
  const position = new Map(model.order.map((key, index) => [key, index]));
  for (const run of model.runs) {
    const keys = run.split(RUN_SEP);
    for (let i = 1; i < keys.length; i++) {
      if ((position.get(keys[i]!) ?? 0) <= (position.get(keys[i - 1]!) ?? 0)) return false;
    }
  }
  return true;
}

function descendants(model: MergedElementModel, found: MergedElementModel[] = []): MergedElementModel[] {
  for (const child of model.children.values()) {
    found.push(child);
    descendants(child, found);
  }
  return found;
}

function resolveNamespaceLayout(root: MergedElementModel): {
  targetNamespace: string;
  elementFormDefault: 'qualified' | 'unqualified';
  prefix: string;
} {
  const childNamespaces = new Set(descendants(root).map((m) => m.ns));
  const targetNamespace = root.ns;
  let elementFormDefault: 'qualified' | 'unqualified' = 'qualified';

  if (childNamespaces.size === 1 && childNamespaces.has('') && targetNamespace) {
    elementFormDefault = 'unqualified';
  } else if ([...childNamespaces].some((ns) => ns !== targetNamespace)) {
    const all = [...new Set([targetNamespace, ...childNamespaces])].map((ns) => ns || '(no namespace)');
    throw new Error(
      `Elements use multiple namespaces (${all.join(', ')}). Generate schemas for each namespace separately.`
    );
  }
  const validPrefix = root.prefix && root.prefix !== 'xs' && !/^xml/i.test(root.prefix);
  return {
    targetNamespace,
    elementFormDefault,
    prefix: targetNamespace ? (validPrefix ? root.prefix : 'tns') : '',
  };
}

const escapeAttr = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

function occurrenceAttrs(entry: { min: number; max: number }, allOptional: boolean): string {
  return (allOptional || entry.min === 0 ? ' minOccurs="0"' : '') + (entry.max > 1 ? ' maxOccurs="unbounded"' : '');
}

function writeSchema(
  root: MergedElementModel,
  layout: { targetNamespace: string; elementFormDefault: 'qualified' | 'unqualified'; prefix: string },
  options: Required<XmlToXsdOptions>
): string {
  const lines: string[] = [];
  const write = (level: number, text: string) => lines.push('  '.repeat(level) + text);
  const blind = options.design === 'venetian-blind';
  const typeNames = new Map<MergedElementModel, string>();
  const usedTypeNames = new Set<string>();
  const pendingTypes: MergedElementModel[] = [];

  const kindOf = (model: MergedElementModel): 'simple' | 'simpleContent' | 'complex' => {
    if (!model.children.size && !model.attributes.size) return 'simple';
    if (!model.children.size && model.text.nonEmpty) return 'simpleContent';
    return 'complex';
  };

  const writeAttributes = (model: MergedElementModel, level: number) => {
    for (const [name, entry] of model.attributes) {
      const required = entry.count === model.instances && !options.allOptional ? ' use="required"' : '';
      write(
        level,
        `<xs:attribute name="${escapeAttr(name)}" type="${valueType(entry.state, options.inferTypes)}"${required}/>`
      );
    }
  };

  const mixedAttr = (model: MergedElementModel) =>
    model.children.size && (model.hasText || model.text.nonEmpty) ? ' mixed="true"' : '';

  const typeNameFor = (model: MergedElementModel): string => {
    let name = typeNames.get(model);
    if (!name) {
      const base = `${model.name}Type`;
      name = base;
      for (let counter = 2; usedTypeNames.has(name); counter++) name = `${base}${counter}`;
      usedTypeNames.add(name);
      typeNames.set(model, name);
      pendingTypes.push(model);
    }
    return name;
  };

  const writeTypeContent = (model: MergedElementModel, level: number) => {
    if (kindOf(model) === 'simpleContent') {
      write(level, '<xs:simpleContent>');
      write(level + 1, `<xs:extension base="${valueType(model.text, options.inferTypes)}">`);
      writeAttributes(model, level + 2);
      write(level + 1, '</xs:extension>');
      write(level, '</xs:simpleContent>');
      return;
    }
    if (model.children.size) {
      const seq = sequenceFits(model);
      write(level, seq ? '<xs:sequence>' : '<xs:choice minOccurs="0" maxOccurs="unbounded">');
      for (const key of model.order) {
        const child = model.children.get(key);
        if (child) {
          writeElement(child, level + 1, seq ? model.counts.get(key) ?? null : null);
        }
      }
      write(level, seq ? '</xs:sequence>' : '</xs:choice>');
    }
    writeAttributes(model, level);
  };

  function writeElement(
    model: MergedElementModel,
    level: number,
    entry: { min: number; max: number } | null
  ): void {
    const head = `<xs:element name="${escapeAttr(model.name)}"${
      entry ? occurrenceAttrs(entry, options.allOptional) : ''
    }${model.nillable ? ' nillable="true"' : ''}`;
    const kind = kindOf(model);
    if (kind === 'simple') {
      write(level, `${head} type="${valueType(model.text, options.inferTypes)}"/>`);
    } else if (blind) {
      write(level, `${head} type="${layout.prefix ? `${layout.prefix}:` : ''}${typeNameFor(model)}"/>`);
    } else {
      write(level, `${head}>`);
      write(level + 1, `<xs:complexType${mixedAttr(model)}>`);
      writeTypeContent(model, level + 2);
      write(level + 1, '</xs:complexType>');
      write(level, '</xs:element>');
    }
  }

  lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  const nsDecl = layout.targetNamespace
    ? ` xmlns:${layout.prefix}="${escapeAttr(layout.targetNamespace)}" targetNamespace="${escapeAttr(layout.targetNamespace)}"`
    : '';
  lines.push(`<xs:schema xmlns:xs="${XSD_NS}"${nsDecl} elementFormDefault="${layout.elementFormDefault}">`);
  writeElement(root, 1, null);
  for (const model of pendingTypes) {
    write(1, `<xs:complexType name="${typeNames.get(model)}"${mixedAttr(model)}>`);
    writeTypeContent(model, 2);
    write(1, '</xs:complexType>');
  }
  lines.push('</xs:schema>');
  return `${lines.join('\n')}\n`;
}

export function generateXsdFromXml(xml: string, options: XmlToXsdOptions = {}): XmlToXsdResult {
  const settings: Required<XmlToXsdOptions> = {
    design: options.design ?? 'russian-doll',
    inferTypes: options.inferTypes ?? true,
    allOptional: options.allOptional ?? true,
  };
  if (settings.design !== 'russian-doll' && settings.design !== 'venetian-blind') {
    throw new Error(`Unknown design "${settings.design}"`);
  }
  const rootElement = parseXmlTree(xml);
  const warnings = new Set<string>();
  const root = newModel(rootElement);
  collectModel(root, rootElement, warnings);
  const layout = resolveNamespaceLayout(root);
  return {
    xsd: writeSchema(root, layout, settings),
    rootName: root.name,
    warnings: [...warnings],
  };
}
