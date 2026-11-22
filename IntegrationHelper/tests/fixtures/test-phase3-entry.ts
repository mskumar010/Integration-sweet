import { KeystoreView } from '../../src/content/ui/keystoreView';
import { DeepSearchEngine } from '../../src/services/deepSearchEngine';
import { DataStoreClient } from '../../src/services/dataStoreClient';

// Mock CPI OData APIs for local browser testing
const originalFetch = window.fetch;
window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = typeof input === 'string' ? input : input.toString();

  if (url.includes('/api/v1/KeystoreEntries') || url.includes('/itspaces/odata/api/v1/KeystoreEntries')) {
    const mockData = {
      d: {
        results: [
          {
            Alias: 'sap_btp_client_cert',
            ValidNotAfter: new Date(Date.now() - 2 * 86400000).toISOString(),
            ValidNotBefore: new Date(Date.now() - 365 * 86400000).toISOString(),
            KeyType: 'Certificate',
          },
          {
            Alias: 's4hana_outbound_keypair',
            ValidNotAfter: new Date(Date.now() + 14 * 86400000).toISOString(),
            ValidNotBefore: new Date(Date.now() - 300 * 86400000).toISOString(),
            KeyType: 'KeyPair',
          },
          {
            Alias: 'successfactors_api_cert',
            ValidNotAfter: new Date(Date.now() + 65 * 86400000).toISOString(),
            ValidNotBefore: new Date(Date.now() - 200 * 86400000).toISOString(),
            KeyType: 'Certificate',
          },
          {
            Alias: 'digicert_global_root_ca',
            ValidNotAfter: new Date(Date.now() + 400 * 86400000).toISOString(),
            ValidNotBefore: new Date(Date.now() - 500 * 86400000).toISOString(),
            KeyType: 'Certificate',
          },
        ],
      },
    };
    return new Response(JSON.stringify(mockData), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  return originalFetch(input, init);
};

// Initialize Keystore View
const keystoreTarget = document.getElementById('keystore-root');
if (keystoreTarget) {
  const keystoreView = new KeystoreView();
  keystoreView.mount(keystoreTarget);
}

// Initialize IflwParser & DeepSearchEngine Demo
const searchInput = document.getElementById('search-input') as HTMLInputElement;
const searchResults = document.getElementById('search-results');

const sampleXml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn2:definitions xmlns:bpmn2="http://www.omg.org/spec/BPMN/20100524/MODEL"
                   xmlns:ifl="http://sap.com/cpi/adapter" id="Definitions_1">
  <bpmn2:collaboration id="Collaboration_1">
    <bpmn2:messageFlow id="Flow_1" name="CallOrderProcess" sourceRef="P1" targetRef="P2">
      <bpmn2:extensionElements>
        <ifl:property key="ComponentType" value="ProcessDirect"/>
        <ifl:property key="address" value="/orders/process"/>
        <ifl:property key="direction" value="Receiver"/>
      </bpmn2:extensionElements>
    </bpmn2:messageFlow>
    <bpmn2:messageFlow id="Flow_2" name="DynamicPayment" sourceRef="P1" targetRef="P3">
      <bpmn2:extensionElements>
        <ifl:property key="ComponentType" value="ProcessDirect"/>
        <ifl:property key="address" value="\${header.paymentServiceUrl}"/>
        <ifl:property key="direction" value="Receiver"/>
      </bpmn2:extensionElements>
    </bpmn2:messageFlow>
    <bpmn2:messageFlow id="Flow_3" name="JMSDispatch" sourceRef="P1" targetRef="P4">
      <bpmn2:extensionElements>
        <ifl:property key="ComponentType" value="JMS"/>
        <ifl:property key="QueueName" value="Order_Dispatch_Queue"/>
        <ifl:property key="direction" value="Receiver"/>
      </bpmn2:extensionElements>
    </bpmn2:messageFlow>
  </bpmn2:collaboration>
  <bpmn2:process id="Process_1">
    <bpmn2:callActivity id="Call_1" name="Format Payload">
      <bpmn2:extensionElements>
        <ifl:property key="script" value="transformOrder.groovy"/>
        <ifl:property key="subScript" value="executeTransform"/>
      </bpmn2:extensionElements>
    </bpmn2:callActivity>
  </bpmn2:process>
</bpmn2:definitions>`;

const engine = new DeepSearchEngine();
engine.indexIFlow('IFlow_Order_Processing', sampleXml, { name: 'Order Processing Service' });

function renderSearch(query = '') {
  if (!searchResults) return;
  const whereUsed = engine.searchWhereUsed(query);
  const fullText = query.trim() ? engine.searchFullText(query) : [];

  let html = `<div style="padding: 12px; background: #fff; border-radius: 6px; border: 1px solid #e5e7eb;">
    <h4 style="margin: 0 0 8px 0; font-size: 14px; color: #111;">Where-Used Results (${whereUsed.length})</h4>`;

  if (whereUsed.length === 0) {
    html += `<p style="color: #6b7280; font-size: 13px;">No endpoints match query.</p>`;
  } else {
    for (const res of whereUsed) {
      const isDynamic = res.matches.some((m) => m.isDynamic);
      html += `<div style="padding: 6px 0; border-bottom: 1px solid #f3f4f6;">
        <span style="font-weight: 600; color: #0070f2;">[${res.type}] ${res.endpoint}</span>
        ${isDynamic ? '<span style="color: #e9730c; font-size: 11px;">(Dynamic \\${...})</span>' : ''}
        <div style="font-size: 12px; color: #374151;">Referenced in: <b>${res.consumers.map(c => c.iflowName).join(', ')}</b></div>
      </div>`;
    }
  }

  html += `<h4 style="margin: 16px 0 8px 0; font-size: 14px; color: #111;">Full-Text Search Matches (${fullText.length})</h4>`;
  if (fullText.length === 0) {
    html += `<p style="color: #6b7280; font-size: 13px;">No text matches.</p>`;
  } else {
    for (const match of fullText) {
      html += `<div style="padding: 4px 0; font-size: 12px; font-family: monospace;">Line ${match.line}: <code>${match.snippet}</code></div>`;
    }
  }
  html += `</div>`;
  searchResults.innerHTML = html;
}

if (searchInput) {
  searchInput.addEventListener('input', (e) => {
    renderSearch((e.target as HTMLInputElement).value);
  });
  renderSearch();
}

// Initialize DataStoreClient Decoder Demo
const datastoreTarget = document.getElementById('datastore-root');
if (datastoreTarget) {
  const sampleMimeBase64 = "PD94bWwgdmVyc2lvbj0iMS4wIiBlbmNvZGluZz0iVVRGLTgiPz4KPG9yZGVyPgogIDxpZD4x\r\nMjM0NTwvaWQ+CiAgPHN0YXR1cz5DT01QTEVURUQ8L3N0YXR1cz4KPC9vcmRlcj4=";
  const decodedResult = DataStoreClient.safeBase64Decode(sampleMimeBase64);

  datastoreTarget.innerHTML = `
    <div style="padding: 12px; background: #fff; border-radius: 6px; border: 1px solid #e5e7eb;">
      <div style="margin-bottom: 6px; font-weight: 600; font-size: 13px;">Encoded Base64 Payload (with MIME \\r\\n wraps):</div>
      <pre style="background: #f9fafb; padding: 8px; border-radius: 4px; font-size: 11px; overflow-x: auto;">${sampleMimeBase64}</pre>
      <div style="margin: 8px 0 6px 0; font-weight: 600; font-size: 13px; color: #107e3e;">Decoded XML Payload (isBase64: ${decodedResult.isBase64}):</div>
      <pre style="background: #f0fdf4; border: 1px solid #bbf7d0; padding: 8px; border-radius: 4px; font-size: 11px; overflow-x: auto; color: #166534;">${decodedResult.decoded.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</pre>
    </div>
  `;
}
