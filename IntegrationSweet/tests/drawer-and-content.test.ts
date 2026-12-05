// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IflwParser } from '../src/common/iflwParser';
import { TraceBadgeManager } from '../src/content/cpi/traceBadges';
import { IntegrationDrawer } from '../src/content/ui/drawer';
import { MessageLogsModal } from '../src/content/ui/messageLogsModal';
import { TraceModal } from '../src/content/ui/traceModal';

function createChromeMock() {
  const syncStore: Record<string, unknown> = { openMessageSidebarOnStartup: false };
  const localStore: Record<string, unknown> = {};
  return {
    runtime: { id: 'test-ext-id', getManifest: () => ({ version: '1.0.4' }), lastError: null },
    storage: {
      sync: {
        get: vi.fn((_keys, cb) => cb?.(syncStore)),
        set: vi.fn((items, cb) => {
          Object.assign(syncStore, items);
          cb?.();
        }),
      },
      local: {
        get: vi.fn((_keys, cb) => cb?.(localStore)),
        set: vi.fn((items, cb) => {
          Object.assign(localStore, items);
          cb?.();
        }),
        remove: vi.fn((keys, cb) => {
          const list = Array.isArray(keys) ? keys : [keys];
          list.forEach((k) => delete localStore[k]);
          cb?.();
        }),
      },
      onChanged: {
        addListener: vi.fn(),
        removeListener: vi.fn(),
      },
    },
  };
}

describe('IntegrationDrawer & Inline Trace Integration', () => {
  let drawer: IntegrationDrawer;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.stubGlobal('chrome', createChromeMock());
    const jsonInit = { status: 200, headers: { 'Content-Type': 'application/json' } };
    fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('MessageProcessingLogs/$count')) {
        return new Response('2', { status: 200, headers: { 'Content-Type': 'text/plain' } });
      }
      if (url.includes('MessageProcessingLogs(') && url.includes('CustomHeaderProperties')) {
        return new Response(
          JSON.stringify({
            d: {
              MessageGuid: 'MSG-1',
              Status: 'FAILED',
              LogLevel: 'TRACE',
              LogStart: '/Date(1700000000000)/',
              LogEnd: '/Date(1700000001500)/',
              IntegrationFlowName: 'Flow_Order',
              CustomHeaderProperties: { results: [{ Name: 'OrderId', Value: 'ORD-42' }] },
            },
          }),
          jsonInit
        );
      }
      if (url.includes('/Attachments')) {
        return new Response(JSON.stringify({ d: { results: [] } }), jsonInit);
      }
      if (url.includes('/MessageStoreEntries')) {
        return new Response(JSON.stringify({ d: { results: [] } }), jsonInit);
      }
      if (url.includes('MessageProcessingLogs')) {
        return new Response(
          JSON.stringify({
            d: {
              results: [
                {
                  MessageGuid: 'MSG-1',
                  Status: 'COMPLETED',
                  LogLevel: 'TRACE',
                  LogStart: '/Date(1700000000000)/',
                  LogEnd: '/Date(1700000001500)/',
                  IntegrationFlowName: 'Flow_Order',
                },
              ],
            },
          }),
          jsonInit
        );
      }
      return new Response(JSON.stringify({ d: { results: [] } }), jsonInit);
    });
    vi.stubGlobal('fetch', fetchMock);
    drawer = new IntegrationDrawer();
  });

  afterEach(() => {
    TraceBadgeManager.destroy();
    MessageLogsModal.closeActive();
    TraceModal.hide();
    drawer.destroy();
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('mounts Shadow DOM drawer without adding layout-breaking body margin classes', () => {
    drawer.mount();
    const host = document.getElementById('ih-drawer-host');
    expect(host).not.toBeNull();
    expect(document.body.classList.contains('ih-drawer-open')).toBe(false);
    expect(drawer.isExpanded()).toBe(false);

    drawer.toggleDrawer();
    expect(drawer.isExpanded()).toBe(true);
    drawer.setTheme('dark');
    expect(host?.getAttribute('data-theme')).toBe('dark');
  });

  it('renders Messages, Jump Menu, Info, Runtime, Recent, and Settings tabs cleanly', async () => {
    drawer.mount();
    drawer.setExpanded(true);
    await new Promise((r) => setTimeout(r, 20));

    const shadow = drawer.getShadowRoot()!;
    expect(shadow.getElementById('ih-drawer-content')?.textContent).toContain('Tenant Recent Messages');

    // Open Jump menu
    const jumpBtn = shadow.querySelector('[aria-label="Quick Jump"]') as HTMLButtonElement;
    jumpBtn.click();
    const jumpMenu = shadow.querySelector('.ih-jump-menu');
    expect(jumpMenu?.classList.contains('ih-hidden')).toBe(false);
    expect(jumpMenu?.textContent).toContain('All Messages');
    expect(jumpMenu?.textContent).toContain('Keystore');

    // Switch through all modular tabs
    drawer.switchTab('info');
    expect(shadow.getElementById('ih-drawer-content')?.textContent).toContain('Artifact & Runtime Info');

    drawer.switchTab('runtime');
    expect(shadow.getElementById('ih-drawer-content')?.textContent).toContain('Runtime Environments');

    drawer.switchTab('recent');
    await new Promise((r) => setTimeout(r, 20));
    expect(shadow.getElementById('ih-drawer-content')?.textContent).toContain('Recently Visited');

    drawer.switchTab('settings');
    await new Promise((r) => setTimeout(r, 20));
    expect(shadow.getElementById('ih-drawer-content')?.textContent).toContain('Plugins (CPI Helper Compatible)');
  });

  it('marks executed topology sequence flows and skips unexecuted branches cleanly', async () => {
    const xml = `
      <bpmn2:definitions xmlns:bpmn2="http://www.omg.org/spec/BPMN/20100524/MODEL">
        <bpmn2:process id="Process_1">
          <bpmn2:startEvent id="StartEvent_1"/>
          <bpmn2:callActivity id="Script_A"/>
          <bpmn2:endEvent id="End_Executed"/>
          <bpmn2:endEvent id="End_Skipped"/>
          <bpmn2:sequenceFlow id="SequenceFlow_1" sourceRef="StartEvent_1" targetRef="Script_A"/>
          <bpmn2:sequenceFlow id="SequenceFlow_2" sourceRef="Script_A" targetRef="End_Executed"/>
          <bpmn2:sequenceFlow id="SequenceFlow_Skipped" sourceRef="Script_A" targetRef="End_Skipped"/>
        </bpmn2:process>
      </bpmn2:definitions>
    `;
    const topology = IflwParser.parseTopology(xml);

    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const makeEdge = (id: string, d: string) => {
      const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      g.setAttribute('id', `BPMNEdge_${id}`);
      const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p.setAttribute('d', d);
      Object.defineProperty(p, 'getTotalLength', { value: () => 100 });
      Object.defineProperty(p, 'getPointAtLength', { value: (len: number) => ({ x: len, y: 10 }) });
      g.appendChild(p);
      svg.appendChild(g);
    };
    makeEdge('SequenceFlow_1', 'M 0 10 L 100 10');
    makeEdge('SequenceFlow_2', 'M 100 10 L 200 10');
    makeEdge('SequenceFlow_Skipped', 'M 100 10 L 100 110');
    document.body.appendChild(svg);

    const onClick = vi.fn();
    TraceBadgeManager.init(onClick);
    TraceBadgeManager.markExecutedSteps(
      [
        { StepId: 'StartEvent_1', ModelStepId: 'StartEvent_1', ChildCount: 1, RunId: 'RUN-1' },
        { StepId: 'Script_A', ModelStepId: 'Script_A', ChildCount: 2, RunId: 'RUN-1' },
        { StepId: 'End_Executed', ModelStepId: 'End_Executed', ChildCount: 3, RunId: 'RUN-1' },
      ],
      'RUN-1',
      topology
    );

    const flow1Badge = svg.querySelector('#BPMNEdge_SequenceFlow_1 .ih-trace-badge');
    const flow2Badge = svg.querySelector('#BPMNEdge_SequenceFlow_2 .ih-trace-badge');
    const skippedBadge = svg.querySelector('#BPMNEdge_SequenceFlow_Skipped .ih-trace-badge');

    expect(flow1Badge).not.toBeNull();
    expect(flow2Badge).not.toBeNull();
    expect(skippedBadge).toBeNull();

    // Clicking badge opens TraceModal and invokes callback bound to Script_A
    (flow1Badge as SVGGElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 25));
    expect(onClick).toHaveBeenCalledWith(expect.objectContaining({ sequenceFlowId: 'Script_A' }));
    expect(document.getElementById('ih-trace-modal-root')).not.toBeNull();

    TraceBadgeManager.hideInlineTrace();
    expect(svg.querySelectorAll('.ih-trace-badge').length).toBe(0);
  });

  it('opens MessageLogsModal and loads details + CustomHeaderProperties cleanly', async () => {
    MessageLogsModal.open({ flowId: 'Flow_Order', initialMessageGuid: 'MSG-1', theme: 'light' });
    await new Promise((r) => setTimeout(r, 30));

    const host = document.getElementById('ih-message-logs-modal-host');
    expect(host).not.toBeNull();
    const shadow = host!.shadowRoot!;
    expect(shadow.textContent).toContain('Message Processing Logs');
    expect(shadow.textContent).toContain('ORD-42');

    // Close via Escape
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(document.getElementById('ih-message-logs-modal-host')).toBeNull();
  });
});
