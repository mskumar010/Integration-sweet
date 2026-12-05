// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import {
  formatJsonPayload,
  formatXmlPayload,
  jsonToXml,
  xmlToJson,
} from '../src/common/xmlJsonConverter';
import { ConverterModal, convertTimestampInput } from '../src/content/ui/converterModal';

describe('XML <-> JSON Converter & Formatter', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('converts XML with attributes, namespaces, repeated elements, and mixed text into deterministic JSON', () => {
    const xml = `
      <ns0:Order xmlns:ns0="urn:order" id="42">
        <Customer type="vip">Acme &amp; Co</Customer>
        <Item>Book</Item>
        <Item>Pen</Item>
      </ns0:Order>
    `;

    const jsonText = xmlToJson(xml, { pretty: true });
    const parsed = JSON.parse(jsonText);

    expect(parsed['ns0:Order']['@xmlns:ns0']).toBe('urn:order');
    expect(parsed['ns0:Order']['@id']).toBe('42');
    expect(parsed['ns0:Order'].Customer).toEqual({ '@type': 'vip', '#text': 'Acme & Co' });
    expect(parsed['ns0:Order'].Item).toEqual(['Book', 'Pen']);
  });

  it('converts JSON back to valid escaped XML cleanly (including arrays and self-closing leaves)', () => {
    const json = JSON.stringify({
      Order: {
        '@id': '100',
        Customer: { '@tier': 'A&B', '#text': 'Value < 10' },
        EmptyTag: '',
        Line: [{ Sku: 'A1' }, { Sku: 'B2' }],
      },
    });

    const xml = jsonToXml(json, { pretty: true });
    expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(xml).toContain('<Order id="100">');
    expect(xml).toContain('tier="A&amp;B"');
    expect(xml).toContain('Value &lt; 10');
    expect(xml).toContain('<EmptyTag/>');
    expect(xml).toContain('<Sku>A1</Sku>');
    expect(xml).toContain('<Sku>B2</Sku>');

    // Round-trip sanity check
    const roundTripped = JSON.parse(xmlToJson(xml));
    expect(roundTripped.Order['@id']).toBe('100');
    expect(roundTripped.Order.Line).toHaveLength(2);
  });

  it('supports Pretty and Minify formatting for both XML and JSON and throws on malformed input', () => {
    expect(formatXmlPayload('<Root><a>1</a><b>2</b></Root>', true)).toContain('\n  <a>1</a>');
    expect(formatXmlPayload('<Root>\n  <a>1</a>\n</Root>', false)).toBe('<Root><a>1</a></Root>');

    expect(formatJsonPayload('{"a":1,"b":[2,3]}', true)).toContain('\n  "a": 1');
    expect(formatJsonPayload('{\n  "a": 1\n}', false)).toBe('{"a":1}');

    expect(() => xmlToJson('<Unclosed>')).toThrow();
    expect(() => jsonToXml('{bad json')).toThrow();
  });

  it('mounts Shadow DOM ConverterModal with Left Input / Right Output and top direction switching', () => {
    const modal = ConverterModal.open({ theme: 'light', initialDirection: 'xml-to-json' });
    const host = document.getElementById('ih-converter-modal-host');
    const shadow = host?.shadowRoot;
    expect(shadow).toBeTruthy();

    const inputEl = shadow!.getElementById('ih-conv-input') as HTMLTextAreaElement;
    const outputEl = shadow!.getElementById('ih-conv-output') as HTMLTextAreaElement;
    const errEl = shadow!.getElementById('ih-conv-error') as HTMLElement;
    const runBtn = shadow!.getElementById('ih-conv-run-btn') as HTMLButtonElement;
    const swapBtn = shadow!.getElementById('ih-conv-swap-btn') as HTMLButtonElement;
    const dirJsonXml = shadow!.getElementById('ih-conv-dir-json-xml') as HTMLButtonElement;

    expect(shadow!.textContent).toContain('Input (XML)');
    expect(shadow!.textContent).toContain('Output (JSON)');

    inputEl.value = '<Note id="1">Hello</Note>';
    runBtn.click();
    expect(JSON.parse(outputEl.value)).toEqual({ Note: { '@id': '1', '#text': 'Hello' } });
    expect(errEl.style.display).toBe('none');

    // Swap moves output to input and flips direction to JSON -> XML
    swapBtn.click();
    expect(shadow!.textContent).toContain('Input (JSON)');
    expect(shadow!.textContent).toContain('Output (XML)');
    expect(outputEl.value).toContain('<Note id="1">Hello</Note>');

    // Malformed JSON error alert
    dirJsonXml.click();
    inputEl.value = '{bad';
    runBtn.click();
    expect(errEl.style.display).toBe('block');
    expect(errEl.textContent).toBeTruthy();

    // Escape closes modal cleanly
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(ConverterModal.isOpen()).toBe(false);
    expect(document.getElementById('ih-converter-modal-host')).toBeNull();
    modal.close();
  });

  it('converts Unix seconds/ms and ISO-8601 UTC timestamps and switches ConverterModal to UTC/Unix tab', () => {
    const fromSec = convertTimestampInput('1700000000');
    expect(fromSec?.unixMs).toBe(1700000000000);
    expect(fromSec?.isoUtc).toBe('2023-11-14T22:13:20.000Z');

    const fromIso = convertTimestampInput('2026-12-05T12:00:00Z');
    expect(fromIso?.unixSec).toBe(Math.floor(Date.parse('2026-12-05T12:00:00Z') / 1000));
    expect(convertTimestampInput('not-a-date')).toBeNull();

    const modal = ConverterModal.open({ theme: 'dark', initialDirection: 'xml-to-json' });
    const shadow = document.getElementById('ih-converter-modal-host')!.shadowRoot!;
    const timeTabBtn = shadow.getElementById('ih-conv-dir-time') as HTMLButtonElement;
    timeTabBtn.click();

    const timeInput = shadow.getElementById('ih-conv-time-input') as HTMLInputElement;
    timeInput.value = '1700000000';
    timeInput.dispatchEvent(new Event('input'));
    expect(shadow.getElementById('ih-conv-time-panel')?.textContent).toContain('2023-11-14T22:13:20.000Z');

    modal.close();
  });
});
