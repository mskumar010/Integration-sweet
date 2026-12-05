// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DataStoresModal } from '../src/content/ui/dataStoresModal';
import { DeepSearchModal } from '../src/content/ui/deepSearchModal';

describe('DataStoresModal & DeepSearchModal (Stage 4B UI Closure)', () => {
  beforeEach(() => {
    vi.stubGlobal('chrome', {
      runtime: { id: 'ext-1', lastError: null },
      storage: {
        sync: { get: vi.fn((_k, cb) => cb?.({})) },
        local: { get: vi.fn((_k, cb) => cb?.({})) },
      },
    });
  });

  afterEach(() => {
    DataStoresModal.closeActive();
    DeepSearchModal.closeActive();
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('opens DataStoresModal, renders entries and switches to JMS Queues tab', async () => {
    const jsonHdr = { 'Content-Type': 'application/json' };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('DataStoreEntries') && url.includes('$value')) {
          return new Response('<Order><Id>42</Id></Order>', { status: 200 });
        }
        if (url.includes('DataStoreEntries')) {
          return new Response(
            JSON.stringify({
              d: { results: [{ Id: 'DS-1', DataStoreName: 'OrdersStore', MessageId: 'MSG-7' }] },
            }),
            { status: 200, headers: jsonHdr }
          );
        }
        if (url.includes('JmsQueues')) {
          return new Response(
            JSON.stringify({ d: { results: [{ Name: 'ORDER_QUEUE', State: 'ACTIVE', MessagesCount: 4 }] } }),
            { status: 200, headers: jsonHdr }
          );
        }
        return new Response(JSON.stringify({ d: { results: [] } }), { status: 200, headers: jsonHdr });
      })
    );

    DataStoresModal.open({ theme: 'light' });
    await new Promise((r) => setTimeout(r, 40));

    const host = document.getElementById('ih-datastores-modal-host')!;
    expect(host).not.toBeNull();
    expect(host.shadowRoot!.textContent).toContain('OrdersStore');

    // Switch to JMS Queues tab
    const jmsBtn = Array.from(host.shadowRoot!.querySelectorAll('button')).find(
      (b) => b.textContent === 'JMS Queues'
    )!;
    jmsBtn.click();
    await new Promise((r) => setTimeout(r, 40));
    expect(host.shadowRoot!.textContent).toContain('ORDER_QUEUE');

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(document.getElementById('ih-datastores-modal-host')).toBeNull();
  });

  it('opens DeepSearchModal, crawls package iFlows, and finds full-text and Where-Used matches', async () => {
    const jsonHdr = { 'Content-Type': 'application/json' };
    const sampleIflw = `
      <bpmn2:definitions xmlns:bpmn2="http://www.omg.org/spec/BPMN/20100524/MODEL"
                         xmlns:ifl="http:///com.sap.ifl.model/Ifl.xsd">
        <bpmn2:collaboration id="Collaboration_1">
          <bpmn2:messageFlow id="MF_1" sourceRef="Sender" targetRef="Start" name="ProcessDirect_Order">
            <bpmn2:extensionElements>
              <ifl:property key="ComponentType" value="ProcessDirect"/>
              <ifl:property key="direction" value="Sender"/>
              <ifl:property key="address" value="/orders/ingest"/>
            </bpmn2:extensionElements>
          </bpmn2:messageFlow>
        </bpmn2:collaboration>
        <bpmn2:process id="Process_1"><bpmn2:startEvent id="Start"/></bpmn2:process>
      </bpmn2:definitions>
    `;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/1.0/workspace/')) {
          return new Response(JSON.stringify([{ id: 'ws1', technicalName: 'Order_Pkg' }]), {
            status: 200,
            headers: jsonHdr,
          });
        }
        if (url.includes('/artifacts/')) {
          return new Response(
            JSON.stringify([{ entityID: 'ent1', tooltip: 'Order_Flow', name: 'Order Flow', type: 'IFlow' }]),
            { status: 200, headers: jsonHdr }
          );
        }
        if (url.includes('.iflw')) {
          return new Response(sampleIflw, { status: 200 });
        }
        return new Response(JSON.stringify([]), { status: 200, headers: jsonHdr });
      })
    );

    DeepSearchModal.open({ packageId: 'Order_Pkg' });
    const host = document.getElementById('ih-deep-search-modal-host')!;
    const crawlBtn = Array.from(host.shadowRoot!.querySelectorAll('button')).find(
      (b) => b.textContent === 'Index Package iFlows'
    )!;
    crawlBtn.click();
    await new Promise((r) => setTimeout(r, 50));

    expect(host.shadowRoot!.textContent).toContain('1 flows');

    const input = host.shadowRoot!.querySelector('input[type="search"]') as HTMLInputElement;
    input.value = '/orders/ingest';
    input.dispatchEvent(new Event('input'));
    expect(host.shadowRoot!.textContent).toContain('Order Flow');

    const whereBtn = Array.from(host.shadowRoot!.querySelectorAll('button')).find(
      (b) => b.textContent === 'Where-Used Endpoints'
    )!;
    whereBtn.click();
    expect(host.shadowRoot!.textContent).toContain('/orders/ingest');
  });
});
