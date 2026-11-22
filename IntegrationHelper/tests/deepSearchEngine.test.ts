// @vitest-environment happy-dom
import { describe, it, expect, beforeEach } from 'vitest';
import { DeepSearchEngine, IFlowBundle } from '../src/services/deepSearchEngine';

describe('DeepSearchEngine', () => {
  let engine: DeepSearchEngine;

  const iflowOrderSenderXml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn2:definitions xmlns:bpmn2="http://www.omg.org/spec/BPMN/20100524/MODEL"
                   xmlns:ifl="http://sap.com/cpi/adapter"
                   id="Definitions_OrderSender">
  <bpmn2:collaboration id="Collaboration_1">
    <bpmn2:messageFlow id="Flow_PD_Call" name="CallSubflowOrder" sourceRef="Participant_1" targetRef="Participant_2">
      <bpmn2:extensionElements>
        <ifl:property key="ComponentType" value="ProcessDirect"/>
        <ifl:property key="address" value="/orders/validate"/>
        <ifl:property key="direction" value="Receiver"/>
      </bpmn2:extensionElements>
    </bpmn2:messageFlow>
    <bpmn2:messageFlow id="Flow_JMS_Out" name="SendOrderJms" sourceRef="Participant_1" targetRef="Participant_3">
      <bpmn2:extensionElements>
        <ifl:property key="ComponentType" value="JMS"/>
        <ifl:property key="QueueName" value="Orders_Queue_Inbound"/>
        <ifl:property key="direction" value="Receiver"/>
      </bpmn2:extensionElements>
    </bpmn2:messageFlow>
  </bpmn2:collaboration>
  <bpmn2:process id="Process_1">
    <bpmn2:callActivity id="CallActivity_1" name="OrderScript">
      <bpmn2:extensionElements>
        <ifl:property key="script" value="transformOrder.groovy"/>
        <ifl:property key="subScript" value="processData"/>
      </bpmn2:extensionElements>
    </bpmn2:callActivity>
  </bpmn2:process>
</bpmn2:definitions>`;

  const iflowOrderReceiverXml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn2:definitions xmlns:bpmn2="http://www.omg.org/spec/BPMN/20100524/MODEL"
                   xmlns:ifl="http://sap.com/cpi/adapter"
                   id="Definitions_OrderReceiver">
  <bpmn2:collaboration id="Collaboration_2">
    <bpmn2:messageFlow id="Flow_PD_Listen" name="ExposeOrderValidate" sourceRef="Participant_0" targetRef="Participant_1">
      <bpmn2:extensionElements>
        <ifl:property key="ComponentType" value="ProcessDirect"/>
        <ifl:property key="address" value="/orders/validate"/>
        <ifl:property key="direction" value="Sender"/>
      </bpmn2:extensionElements>
    </bpmn2:messageFlow>
    <bpmn2:messageFlow id="Flow_JMS_Consume" name="ConsumeOrderJms" sourceRef="Participant_JMS" targetRef="Participant_1">
      <bpmn2:extensionElements>
        <ifl:property key="ComponentType" value="JMS"/>
        <ifl:property key="QueueName" value="Orders_Queue_Inbound"/>
        <ifl:property key="direction" value="Sender"/>
      </bpmn2:extensionElements>
    </bpmn2:messageFlow>
    <bpmn2:messageFlow id="Flow_PD_Dynamic" name="DynamicForward" sourceRef="Participant_1" targetRef="Participant_4">
      <bpmn2:extensionElements>
        <ifl:property key="ComponentType" value="ProcessDirect"/>
        <ifl:property key="address" value="\${header.dynamicRoute}"/>
        <ifl:property key="direction" value="Receiver"/>
      </bpmn2:extensionElements>
    </bpmn2:messageFlow>
  </bpmn2:collaboration>
</bpmn2:definitions>`;

  const iflowPaymentXml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn2:definitions xmlns:bpmn2="http://www.omg.org/spec/BPMN/20100524/MODEL"
                   xmlns:ifl="http://sap.com/cpi/adapter"
                   id="Definitions_Payment">
  <bpmn2:collaboration id="Collaboration_Payment">
    <bpmn2:messageFlow id="Flow_PD_Payment" name="ExposePayment" sourceRef="Participant_0" targetRef="Participant_1">
      <bpmn2:extensionElements>
        <ifl:property key="ComponentType" value="ProcessDirect"/>
        <ifl:property key="address" value="/payment/authorize"/>
        <ifl:property key="direction" value="Sender"/>
        <ifl:property key="customHeader" value="X-Auth-Token"/>
      </bpmn2:extensionElements>
    </bpmn2:messageFlow>
  </bpmn2:collaboration>
</bpmn2:definitions>`;

  beforeEach(() => {
    engine = new DeepSearchEngine();
  });

  describe('Indexing & Lifecycle', () => {
    it('handles empty bundles or invalid bundle objects gracefully', () => {
      engine.indexIFlow('' as any);
      engine.indexIFlow({ id: '', xmlContent: '' });
      expect(engine.getIFlowCount()).toBe(0);
      expect(engine.getAllEndpoints()).toEqual([]);
    });

    it('indexes single and multiple bundles properly', () => {
      const bundle1: IFlowBundle = {
        id: 'IFlow_Sender',
        name: 'Order Sender Flow',
        packageId: 'PKG_ORDERS',
        xmlContent: iflowOrderSenderXml,
      };
      const bundle2: IFlowBundle = {
        id: 'IFlow_Receiver',
        name: 'Order Receiver Flow',
        packageId: 'PKG_ORDERS',
        xmlContent: iflowOrderReceiverXml,
      };

      engine.indexIFlows([bundle1, bundle2]);

      expect(engine.getIFlowCount()).toBe(2);
      expect(engine.hasIFlow('IFlow_Sender')).toBe(true);
      expect(engine.hasIFlow('IFlow_Receiver')).toBe(true);
      expect(engine.hasIFlow('NonExistent')).toBe(false);
      expect(engine.getIFlow('IFlow_Sender')?.name).toBe('Order Sender Flow');
      expect(engine.getIndexedIFlows().length).toBe(2);
    });

    it('overwrites previous index state when re-indexing an existing IFlow ID', () => {
      engine.indexIFlow({
        id: 'Flow_A',
        xmlContent: iflowOrderSenderXml,
      });

      expect(engine.getAllEndpoints()).toContain('/orders/validate');
      expect(engine.getAllEndpoints()).toContain('Orders_Queue_Inbound');

      // Re-index with Payment XML (different endpoints)
      engine.indexIFlow({
        id: 'Flow_A',
        xmlContent: iflowPaymentXml,
      });

      expect(engine.getIFlowCount()).toBe(1);
      expect(engine.getAllEndpoints()).toContain('/payment/authorize');
      expect(engine.getAllEndpoints()).not.toContain('/orders/validate');
      expect(engine.getAllEndpoints()).not.toContain('Orders_Queue_Inbound');
    });

    it('removes an IFlow and cleans up empty endpoints in the index', () => {
      engine.indexIFlow('Flow_A', iflowOrderSenderXml);
      engine.indexIFlow('Flow_B', iflowOrderReceiverXml);

      expect(engine.getIFlowCount()).toBe(2);
      expect(engine.removeIFlow('NonExistent')).toBe(false);

      expect(engine.removeIFlow('Flow_A')).toBe(true);
      expect(engine.getIFlowCount()).toBe(1);
      // Flow_B still references /orders/validate and Orders_Queue_Inbound
      expect(engine.getAllEndpoints()).toContain('/orders/validate');

      expect(engine.removeIFlow('Flow_B')).toBe(true);
      expect(engine.getIFlowCount()).toBe(0);
      expect(engine.getAllEndpoints().length).toBe(0);
    });

    it('clears all data on clear()', () => {
      engine.indexIFlow('Flow_A', iflowOrderSenderXml);
      expect(engine.getIFlowCount()).toBe(1);
      engine.clear();
      expect(engine.getIFlowCount()).toBe(0);
      expect(engine.getAllEndpoints()).toEqual([]);
      expect(engine.searchWhereUsed('/orders/validate')).toEqual([]);
    });
  });

  describe('Where-Used Search & Inverted Index', () => {
    beforeEach(() => {
      engine.indexIFlow({
        id: 'IFlow_Sender',
        name: 'Order Sender Flow',
        packageId: 'PKG_ORDERS',
        xmlContent: iflowOrderSenderXml,
      });
      engine.indexIFlow({
        id: 'IFlow_Receiver',
        name: 'Order Receiver Flow',
        packageId: 'PKG_ORDERS',
        xmlContent: iflowOrderReceiverXml,
      });
      engine.indexIFlow({
        id: 'IFlow_Payment',
        name: 'Payment Service Flow',
        packageId: 'PKG_FINANCE',
        xmlContent: iflowPaymentXml,
      });
    });

    it('correctly maps ProcessDirect provider and consumer', () => {
      const results = engine.searchWhereUsed('/orders/validate');
      expect(results.length).toBeGreaterThanOrEqual(1);

      const pdResult = results.find((r) => r.endpoint === '/orders/validate');
      expect(pdResult).toBeDefined();
      expect(pdResult?.type).toBe('ProcessDirect');

      // Provider is Receiver flow (direction: Sender)
      expect(pdResult?.providers.length).toBe(1);
      expect(pdResult?.providers[0]?.iflowId).toBe('IFlow_Receiver');
      expect(pdResult?.providers[0]?.role).toBe('Provider');

      // Consumer is Sender flow (direction: Receiver)
      expect(pdResult?.consumers.length).toBe(1);
      expect(pdResult?.consumers[0]?.iflowId).toBe('IFlow_Sender');
      expect(pdResult?.consumers[0]?.role).toBe('Consumer');

      expect(pdResult?.matches.length).toBe(2);
      expect(pdResult?.allMatches.length).toBe(2);
    });

    it('correctly maps JMS producer and consumer', () => {
      const results = engine.searchWhereUsed('Orders_Queue_Inbound');
      expect(results.length).toBeGreaterThanOrEqual(1);

      const jmsResult = results.find((r) => r.endpoint === 'Orders_Queue_Inbound');
      expect(jmsResult).toBeDefined();
      expect(jmsResult?.type).toBe('JMS');

      // Producer is IFlow_Sender (direction: Receiver to JMS)
      expect(jmsResult?.providers.length).toBe(1);
      expect(jmsResult?.providers[0]?.iflowId).toBe('IFlow_Sender');
      expect(jmsResult?.providers[0]?.role).toBe('Producer');

      // Consumer is IFlow_Receiver (direction: Sender from JMS)
      expect(jmsResult?.consumers.length).toBe(1);
      expect(jmsResult?.consumers[0]?.iflowId).toBe('IFlow_Receiver');
      expect(jmsResult?.consumers[0]?.role).toBe('Consumer');
    });

    it('identifies dynamic endpoints and marks isDynamic as true', () => {
      const results = engine.searchWhereUsed('${header.dynamicRoute}');
      expect(results.length).toBe(1);
      expect(results[0]?.endpoint).toBe('${header.dynamicRoute}');
      expect(results[0]?.matches[0]?.isDynamic).toBe(true);
    });

    it('ranks exact matches first, followed by prefix and substring matches', () => {
      // Add an additional endpoint with prefix
      engine.indexIFlow('Flow_Extra', `<?xml version="1.0" encoding="UTF-8"?>
<bpmn2:definitions xmlns:bpmn2="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:ifl="http://sap.com/cpi/adapter">
  <bpmn2:collaboration id="Collab_Extra">
    <bpmn2:messageFlow id="Flow_1" name="Orders">
      <bpmn2:extensionElements>
        <ifl:property key="ComponentType" value="ProcessDirect"/>
        <ifl:property key="address" value="/orders"/>
        <ifl:property key="direction" value="Sender"/>
      </bpmn2:extensionElements>
    </bpmn2:messageFlow>
  </bpmn2:collaboration>
</bpmn2:definitions>`);

      // Search for exact "/orders"
      const results = engine.searchWhereUsed('/orders');
      expect(results.length).toBeGreaterThanOrEqual(2);
      expect(results[0]?.endpoint).toBe('/orders'); // Exact match ranked first
      expect(results[1]?.endpoint).toBe('/orders/validate'); // Prefix match ranked next
    });

    it('is case-insensitive for where-used queries', () => {
      const resultsLower = engine.searchWhereUsed('/orders/validate');
      const resultsUpper = engine.searchWhereUsed('/ORDERS/VALIDATE');
      expect(resultsUpper.length).toBe(resultsLower.length);
      expect(resultsUpper[0]?.endpoint).toBe('/orders/validate');
    });

    it('matches ProcessDirect routes regardless of leading slash discrepancies', () => {
      // Endpoint is indexed as "/orders/validate"
      // User searches without leading slash: "orders/validate"
      const resNoSlash = engine.searchWhereUsed('orders/validate');
      expect(resNoSlash.length).toBeGreaterThanOrEqual(1);
      expect(resNoSlash[0]?.endpoint).toBe('/orders/validate');

      // Index an endpoint without leading slash
      engine.indexIFlow('Flow_NoSlash', `<?xml version="1.0" encoding="UTF-8"?>
<bpmn2:definitions xmlns:bpmn2="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:ifl="http://sap.com/cpi/adapter">
  <bpmn2:collaboration id="Collab_NoSlash">
    <bpmn2:messageFlow id="Flow_NS" name="NoSlashRoute">
      <bpmn2:extensionElements>
        <ifl:property key="ComponentType" value="ProcessDirect"/>
        <ifl:property key="address" value="invoices/process"/>
        <ifl:property key="direction" value="Sender"/>
      </bpmn2:extensionElements>
    </bpmn2:messageFlow>
  </bpmn2:collaboration>
</bpmn2:definitions>`);

      // User searches with leading slash: "/invoices/process"
      const resWithSlash = engine.searchWhereUsed('/invoices/process');
      expect(resWithSlash.length).toBe(1);
      expect(resWithSlash[0]?.endpoint).toBe('invoices/process');
    });

    it('finds endpoints when searching by IFlow ID or channel name', () => {
      const results = engine.searchWhereUsed('ExposePayment');
      expect(results.length).toBe(1);
      expect(results[0]?.endpoint).toBe('/payment/authorize');
    });

    it('returns empty array on empty, whitespace, or null query', () => {
      expect(engine.searchWhereUsed('')).toEqual([]);
      expect(engine.searchWhereUsed('   ')).toEqual([]);
      expect(engine.searchWhereUsed(null as any)).toEqual([]);
    });

    it('returns immutable clones so mutating caller results does not break the index', () => {
      const results1 = engine.searchWhereUsed('/orders/validate');
      expect(results1.length).toBe(1);
      results1[0]!.providers = [];

      const results2 = engine.searchWhereUsed('/orders/validate');
      expect(results2[0]!.providers.length).toBe(1);
    });

    it('computes accurate WhereUsedSummary stats', () => {
      const summary = engine.getWhereUsedSummary();
      expect(summary.totalIFlows).toBe(3);
      expect(summary.totalEndpoints).toBe(4); // /orders/validate, Orders_Queue_Inbound, ${header.dynamicRoute}, /payment/authorize
      expect(summary.processDirectCount).toBe(3);
      expect(summary.jmsQueueCount).toBe(1);
      expect(summary.dynamicCount).toBe(1);
    });
  });

  describe('Full-Text & Regex Search', () => {
    beforeEach(() => {
      engine.indexIFlow({
        id: 'IFlow_Sender',
        name: 'Order Sender Flow',
        packageId: 'PKG_ORDERS',
        xmlContent: iflowOrderSenderXml,
        files: [
          {
            path: 'src/main/resources/script/transformOrder.groovy',
            content: `import com.sap.gateway.ip.core.customdev.util.Message\n\ndef Message processData(Message msg) {\n    def body = msg.getBody(java.lang.String)\n    msg.setHeader("CustomHeader", "ProcessedValue")\n    return msg\n}`,
          },
        ],
      });
      engine.indexIFlow({
        id: 'IFlow_Payment',
        name: 'Payment Service Flow',
        packageId: 'PKG_FINANCE',
        xmlContent: iflowPaymentXml,
      });
    });

    it('returns empty array for empty or whitespace query', () => {
      expect(engine.searchFullText('')).toEqual([]);
      expect(engine.searchFullText('   ')).toEqual([]);
      expect(engine.searchFullText(null as any)).toEqual([]);
      expect(engine.searchFullText(/(?:)/)).toEqual([]);
      expect(engine.searchFullText(new RegExp(''))).toEqual([]);
    });

    it('finds matches in XML content with line and column numbers', () => {
      const matches = engine.searchFullText('Definitions_OrderSender');
      expect(matches.length).toBeGreaterThanOrEqual(1);

      const xmlMatch = matches.find((m) => m.matchedIn === 'xml');
      expect(xmlMatch).toBeDefined();
      expect(xmlMatch?.iflowId).toBe('IFlow_Sender');
      expect(xmlMatch?.line).toBe(4);
      expect(xmlMatch?.column).toBeGreaterThan(0);
      expect(xmlMatch?.snippet).toContain('Definitions_OrderSender');
    });

    it('finds matches in channels and properties', () => {
      const propMatches = engine.searchFullText('X-Auth-Token');
      expect(propMatches.length).toBeGreaterThanOrEqual(1);

      const propMatch = propMatches.find((m) => m.matchedIn === 'property');
      expect(propMatch).toBeDefined();
      expect(propMatch?.iflowId).toBe('IFlow_Payment');
      expect(propMatch?.channelName).toBe('ExposePayment');
      expect(propMatch?.propertyName).toBe('customHeader');
    });

    it('finds matches in script references', () => {
      const scriptMatches = engine.searchFullText('transformOrder.groovy');
      expect(scriptMatches.length).toBeGreaterThanOrEqual(1);

      const scMatch = scriptMatches.find((m) => m.matchedIn === 'script');
      expect(scMatch).toBeDefined();
      expect(scMatch?.iflowId).toBe('IFlow_Sender');
      expect(scMatch?.fileName).toBe('transformOrder.groovy');
    });

    it('finds matches inside supplementary script files', () => {
      const fileMatches = engine.searchFullText('ProcessedValue');
      expect(fileMatches.length).toBeGreaterThanOrEqual(1);

      const fileMatch = fileMatches.find((m) => m.matchedIn === 'file');
      expect(fileMatch).toBeDefined();
      expect(fileMatch?.iflowId).toBe('IFlow_Sender');
      expect(fileMatch?.fileName).toBe('src/main/resources/script/transformOrder.groovy');
      expect(fileMatch?.line).toBe(5);
      expect(fileMatch?.snippet).toContain('ProcessedValue');
    });

    it('supports RegExp queries with global flag resetting', () => {
      const regexMatches = engine.searchFullText(/processdata/i);
      expect(regexMatches.length).toBeGreaterThanOrEqual(1);

      // Subsequent execution with the same regex should yield identical results (no lastIndex corruption)
      const repeatMatches = engine.searchFullText(/processdata/i);
      expect(repeatMatches.length).toBe(regexMatches.length);
    });

    it('respects maxResults option', () => {
      const allXmlMatches = engine.searchFullText('property');
      expect(allXmlMatches.length).toBeGreaterThan(2);

      const limitedMatches = engine.searchFullText('property', { maxResults: 2 });
      expect(limitedMatches.length).toBe(2);
    });

    it('handles case-sensitive searches when specified', () => {
      const sensitiveMatch = engine.searchFullText('Definitions_OrderSender', { caseSensitive: true });
      expect(sensitiveMatch.length).toBeGreaterThanOrEqual(1);

      const mismatch = engine.searchFullText('definitions_ordersender', { caseSensitive: true });
      expect(mismatch.length).toBe(0);
    });
  });
});
