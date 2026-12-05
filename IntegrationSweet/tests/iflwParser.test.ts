// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest';
import { IflwParser } from '../src/common/iflwParser';

describe('IflwParser', () => {
  const sampleIflwXml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn2:definitions xmlns:bpmn2="http://www.omg.org/spec/BPMN/20100524/MODEL"
                   xmlns:ifl="http://sap.com/cpi/adapter"
                   id="Definitions_1">
  <bpmn2:collaboration id="Collaboration_1">
    <bpmn2:messageFlow id="Flow_ProcessDirect_Static" name="CallSubflowStatic" sourceRef="Participant_1" targetRef="Participant_2">
      <bpmn2:extensionElements>
        <ifl:property key="ComponentType" value="ProcessDirect"/>
        <ifl:property key="address" value="/orders/validate"/>
        <ifl:property key="direction" value="Receiver"/>
      </bpmn2:extensionElements>
    </bpmn2:messageFlow>
    <bpmn2:messageFlow id="Flow_ProcessDirect_Dynamic" name="CallSubflowDynamic" sourceRef="Participant_1" targetRef="Participant_3">
      <bpmn2:extensionElements>
        <ifl:property key="ComponentType" value="ProcessDirect"/>
        <ifl:property key="address" value="\${header.targetAddress}"/>
        <ifl:property key="direction" value="Receiver"/>
      </bpmn2:extensionElements>
    </bpmn2:messageFlow>
    <bpmn2:messageFlow id="Flow_JMS_Queue" name="SendToJMS" sourceRef="Participant_1" targetRef="Participant_4">
      <bpmn2:extensionElements>
        <ifl:property key="ComponentType" value="JMS"/>
        <ifl:property key="QueueName" value="Orders_Inbound_Q"/>
        <ifl:property key="direction" value="Receiver"/>
      </bpmn2:extensionElements>
    </bpmn2:messageFlow>
    <bpmn2:messageFlow id="Flow_HTTPS_Sender" name="InboundHTTPS" sourceRef="Participant_0" targetRef="Participant_1">
      <bpmn2:extensionElements>
        <ifl:property key="ComponentType" value="HTTPS"/>
        <ifl:property key="url" value="/v1/orders/create"/>
        <ifl:property key="direction" value="Sender"/>
      </bpmn2:extensionElements>
    </bpmn2:messageFlow>
  </bpmn2:collaboration>
  <bpmn2:process id="Process_1" isExecutable="false">
    <bpmn2:callActivity id="CallActivity_Groovy" name="Format Payload">
      <bpmn2:extensionElements>
        <ifl:property key="script" value="formatPayload.groovy"/>
        <ifl:property key="subScript" value="processData"/>
      </bpmn2:extensionElements>
    </bpmn2:callActivity>
    <bpmn2:serviceTask id="ServiceTask_JS" name="Validate Rules">
      <bpmn2:extensionElements>
        <ifl:property key="scriptFile" value="validateRules.js"/>
        <ifl:property key="scriptFunction" value="validate"/>
      </bpmn2:extensionElements>
    </bpmn2:serviceTask>
  </bpmn2:process>
</bpmn2:definitions>`;

  it('handles empty, null, or invalid XML strings gracefully', () => {
    expect(IflwParser.parse('')).toEqual({
      channels: [],
      scripts: [],
      processDirectEndpoints: [],
      jmsQueues: [],
    });

    expect(IflwParser.parse('<<<invalid xml>>>')).toEqual({
      channels: [],
      scripts: [],
      processDirectEndpoints: [],
      jmsQueues: [],
    });
  });

  it('extracts all message flows and classifies component types and directions', () => {
    const summary = IflwParser.parse(sampleIflwXml);
    expect(summary.channels.length).toBe(4);

    const staticPd = summary.channels.find((c) => c.id === 'Flow_ProcessDirect_Static');
    expect(staticPd).toBeDefined();
    expect(staticPd?.componentType).toBe('ProcessDirect');
    expect(staticPd?.endpoint).toBe('/orders/validate');
    expect(staticPd?.isDynamic).toBe(false);
    expect(staticPd?.direction).toBe('Receiver');

    const dynamicPd = summary.channels.find((c) => c.id === 'Flow_ProcessDirect_Dynamic');
    expect(dynamicPd).toBeDefined();
    expect(dynamicPd?.isDynamic).toBe(true);
    expect(dynamicPd?.endpoint).toBe('${header.targetAddress}');

    const jmsChannel = summary.channels.find((c) => c.id === 'Flow_JMS_Queue');
    expect(jmsChannel).toBeDefined();
    expect(jmsChannel?.endpoint).toBe('Orders_Inbound_Q');
    expect(jmsChannel?.componentType).toBe('JMS');

    const httpsSender = summary.channels.find((c) => c.id === 'Flow_HTTPS_Sender');
    expect(httpsSender).toBeDefined();
    expect(httpsSender?.direction).toBe('Sender');
    expect(httpsSender?.endpoint).toBe('/v1/orders/create');
  });

  it('aggregates ProcessDirect and JMS endpoints', () => {
    const summary = IflwParser.parse(sampleIflwXml);
    expect(summary.processDirectEndpoints.length).toBe(2);
    expect(summary.processDirectEndpoints[0]).toEqual({
      address: '/orders/validate',
      isDynamic: false,
      direction: 'Receiver',
    });
    expect(summary.processDirectEndpoints[1]).toEqual({
      address: '${header.targetAddress}',
      isDynamic: true,
      direction: 'Receiver',
    });

    expect(summary.jmsQueues.length).toBe(1);
    expect(summary.jmsQueues[0]).toEqual({
      queueName: 'Orders_Inbound_Q',
      isDynamic: false,
      direction: 'Receiver',
    });
  });

  it('extracts script references from callActivity and serviceTask elements', () => {
    const summary = IflwParser.parse(sampleIflwXml);
    expect(summary.scripts.length).toBe(2);

    expect(summary.scripts[0]).toEqual({
      fileName: 'formatPayload.groovy',
      functionName: 'processData',
      stepId: 'CallActivity_Groovy',
    });

    expect(summary.scripts[1]).toEqual({
      fileName: 'validateRules.js',
      functionName: 'validate',
      stepId: 'ServiceTask_JS',
    });
  });
});
