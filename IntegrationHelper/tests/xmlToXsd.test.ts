import { describe, expect, it } from 'vitest';
import { generateXsdFromXml } from '../src/common/xmlToXsd';

describe('xmlToXsd', () => {
  it('generates russian-doll XSD with inferred types and optional occurrences', () => {
    const sample = `
      <Order id="101">
        <Customer>Acme Corp</Customer>
        <Item>
          <Qty>2</Qty>
          <Price>19.95</Price>
          <Active>true</Active>
        </Item>
        <Item>
          <Qty>5</Qty>
          <Price>9.50</Price>
          <Active>false</Active>
          <Discount>1.00</Discount>
        </Item>
      </Order>
    `;
    const res = generateXsdFromXml(sample, {
      design: 'russian-doll',
      inferTypes: true,
      allOptional: true,
    });
    expect(res.rootName).toBe('Order');
    expect(res.xsd).toContain('<xs:schema');
    expect(res.xsd).toContain('name="Order"');
    expect(res.xsd).toContain('type="xs:int"');
    expect(res.xsd).toContain('type="xs:decimal"');
    expect(res.xsd).toContain('type="xs:boolean"');
    expect(res.xsd).toContain('maxOccurs="unbounded"');
    expect(res.xsd).toContain('minOccurs="0"');
  });

  it('supports venetian-blind design with named complexTypes', () => {
    const sample = '<Root><Header><Code>A1</Code></Header></Root>';
    const res = generateXsdFromXml(sample, {
      design: 'venetian-blind',
      inferTypes: false,
      allOptional: false,
    });
    expect(res.xsd).toContain('<xs:complexType name=');
    expect(res.xsd).toContain('type="xs:string"');
  });

  it('throws clean error on malformed XML', () => {
    expect(() => generateXsdFromXml('<Broken><Unclosed></Broken>')).toThrow();
  });
});
