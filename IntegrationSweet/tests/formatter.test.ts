import { describe, it, expect } from 'vitest';
import {
  detectPayloadType,
  formatXml,
  formatJson,
  prettifyPayload,
  tokenizeXml,
} from '../src/common/formatter';

describe('Payload Formatter & Type Detection', () => {
  describe('detectPayloadType', () => {
    it('identifies XML payloads starting with <', () => {
      expect(detectPayloadType('<root><item>1</item></root>')).toBe('xml');
      expect(detectPayloadType('   <?xml version="1.0"?><data/>')).toBe('xml');
    });

    it('identifies JSON payloads starting with { or [', () => {
      expect(detectPayloadType('{"key": "value"}')).toBe('json');
      expect(detectPayloadType('   [1, 2, 3]')).toBe('json');
    });

    it('identifies SQL payloads by keywords', () => {
      expect(detectPayloadType('SELECT id, name FROM users WHERE active = 1')).toBe('sql');
      expect(detectPayloadType('--sql SELECT * FROM table')).toBe('sql');
    });

    it('defaults to text for unknown formats', () => {
      expect(detectPayloadType('Hello world! Just plain text.')).toBe('text');
      expect(detectPayloadType('')).toBe('text');
      expect(detectPayloadType(null)).toBe('text');
    });
  });

  describe('tokenizeXml', () => {
    it('tokenizes tags, comments, cdata, and processing instructions', () => {
      const xml = '<?xml version="1.0"?><!-- comment --><root><![CDATA[cdata content]]></root>';
      const tokens = tokenizeXml(xml);

      expect(tokens.some((t) => t.type === 'pi')).toBe(true);
      expect(tokens.some((t) => t.type === 'comment')).toBe(true);
      expect(tokens.some((t) => t.type === 'cdata')).toBe(true);
      expect(tokens.some((t) => t.type === 'open')).toBe(true);
      expect(tokens.some((t) => t.type === 'close')).toBe(true);
    });
  });

  describe('formatXml', () => {
    it('indents nested XML cleanly', () => {
      const unformatted = '<root><child><grandchild>val</grandchild></child></root>';
      const formatted = formatXml(unformatted, 2);

      const expected = `<root>
  <child>
    <grandchild>val</grandchild>
  </child>
</root>`;
      expect(formatted).toBe(expected);
    });

    it('preserves CDATA sections without breaking content', () => {
      const unformatted = '<payload><data><![CDATA[some <raw> content & symbols]]></data></payload>';
      const formatted = formatXml(unformatted, 2);

      expect(formatted).toContain('<![CDATA[some <raw> content & symbols]]>');
    });

    it('handles self-closing tags and attributes', () => {
      const unformatted = '<catalog><book id="101" price="29.99"/><book id="102"/></catalog>';
      const formatted = formatXml(unformatted, 2);

      expect(formatted).toContain('  <book id="101" price="29.99"/>');
      expect(formatted).toContain('  <book id="102"/>');
    });
  });

  describe('formatJson', () => {
    it('indents objects and arrays correctly', () => {
      const unformatted = '{"name":"OrderService","items":[1,2,{"id":"abc"}]}';
      const formatted = formatJson(unformatted, 2);

      expect(formatted).toContain('{\n  "name": "OrderService"');
      expect(formatted).toContain('  "items": [\n    1,\n    2,\n    {\n      "id": "abc"\n    }\n  ]');
    });

    it('preserves large integers and numbers without loss', () => {
      const unformatted = '{"bigInt":90071992547409923847293847,"ratio":1.234567890123456789}';
      const formatted = formatJson(unformatted, 2);

      expect(formatted).toContain('90071992547409923847293847');
      expect(formatted).toContain('1.234567890123456789');
    });

    it('keeps empty objects and arrays compact', () => {
      const unformatted = '{"emptyObj":{},"emptyArr":[]}';
      const formatted = formatJson(unformatted, 2);

      expect(formatted).toContain('"emptyObj": {}');
      expect(formatted).toContain('"emptyArr": []');
    });
  });

  describe('prettifyPayload', () => {
    it('returns PrettifyResult and does not throw on invalid syntax', () => {
      const brokenXml = '<root><unclosed>text</root>';
      const resXml = prettifyPayload(brokenXml);
      expect(resXml.type).toBe('xml');
      expect(typeof resXml.text).toBe('string');

      const brokenJson = '{"broken": [1, 2, }';
      const resJson = prettifyPayload(brokenJson);
      expect(resJson.type).toBe('json');
      expect(typeof resJson.text).toBe('string');
    });
  });
});
