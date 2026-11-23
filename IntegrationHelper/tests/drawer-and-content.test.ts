// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Drawer } from '../src/content/ui/drawer';
import { EnvironmentStripe } from '../src/content/cpi/environmentStripe';
import { TraceBadgeManager } from '../src/content/cpi/traceBadges';
import { TraceModal } from '../src/content/ui/traceModal';
import { CpiApiClient } from '../src/content/cpi/api';

describe('IntegrationHelper Content & Drawer Subsystem', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    vi.clearAllMocks();

    // Mock chrome.storage.local
    (globalThis as unknown as { chrome: unknown }).chrome = {
      storage: {
        local: {
          get: vi.fn((_keys, cb) => cb({})),
          set: vi.fn(),
        },
      },
      runtime: {
        id: 'integration-helper-test',
      },
    };
  });

  afterEach(() => {
    TraceBadgeManager.destroy();
    document.body.innerHTML = '';
  });

  describe('EnvironmentStripe', () => {
    it('injects a 3px accent stripe onto the viewport top', () => {
      EnvironmentStripe.inject();

      const stripe = document.getElementById('ih-env-stripe');
      expect(stripe).not.toBeNull();
      expect(stripe?.style.position).toBe('fixed');
      expect(stripe?.style.top).toBe('0px');
      expect(stripe?.style.height).toBe('3px');
      expect(stripe?.getAttribute('data-env-tier')).toBeDefined();

      // Idempotency: multiple inject calls do not produce multiple stripes
      EnvironmentStripe.inject();
      const stripes = document.querySelectorAll('#ih-env-stripe');
      expect(stripes.length).toBe(1);

      EnvironmentStripe.remove();
      expect(document.getElementById('ih-env-stripe')).toBeNull();
    });
  });

  describe('Right-Docked Drawer & Shadow DOM Isolation', () => {
    it('mounts into an isolated Shadow DOM root with rail and collapsed body', () => {
      const drawer = new Drawer(':host { --ih-rail-width: 44px; }');
      drawer.mount();

      const host = document.getElementById('ih-drawer-host');
      expect(host).not.toBeNull();
      expect(host?.shadowRoot).not.toBeNull();

      const shadow = host?.shadowRoot!;
      const drawerRoot = shadow.querySelector('.ih-drawer-root');
      expect(drawerRoot).not.toBeNull();
      expect(drawerRoot?.classList.contains('ih-drawer-collapsed')).toBe(true);

      // Verify 44px Rail exists
      const rail = shadow.querySelector('.ih-drawer-rail');
      expect(rail).not.toBeNull();

      // Rail should have logo and tab buttons
      const logo = shadow.querySelector('.ih-rail-logo');
      expect(logo).not.toBeNull();

      const msgBtn = shadow.getElementById('ih-tab-btn-messages');
      const traceBtn = shadow.getElementById('ih-tab-btn-trace');
      const logsBtn = shadow.getElementById('ih-tab-btn-logs');
      const infoBtn = shadow.getElementById('ih-tab-btn-info');
      expect(msgBtn).not.toBeNull();
      expect(traceBtn).not.toBeNull();
      expect(logsBtn).not.toBeNull();
      expect(infoBtn).not.toBeNull();

      drawer.destroy();
      expect(document.getElementById('ih-drawer-host')).toBeNull();
    });

    it('expands on open() and collapses on close(), pushing body layout beside drawer', () => {
      const drawer = new Drawer();
      drawer.mount();

      const host = document.getElementById('ih-drawer-host');
      const drawerRoot = host?.shadowRoot?.querySelector('.ih-drawer-root');

      expect(drawer.isExpanded()).toBe(false);
      expect(drawerRoot?.classList.contains('ih-drawer-collapsed')).toBe(true);
      expect(document.body.classList.contains('ih-drawer-collapsed')).toBe(true);

      drawer.open();
      expect(drawer.isExpanded()).toBe(true);
      expect(drawerRoot?.classList.contains('ih-drawer-collapsed')).toBe(false);
      expect(document.body.classList.contains('ih-drawer-open')).toBe(true);
      expect(document.body.classList.contains('ih-drawer-collapsed')).toBe(false);

      drawer.close();
      expect(drawer.isExpanded()).toBe(false);
      expect(drawerRoot?.classList.contains('ih-drawer-collapsed')).toBe(true);
      expect(document.body.classList.contains('ih-drawer-collapsed')).toBe(true);
      expect(document.body.classList.contains('ih-drawer-open')).toBe(false);

      drawer.destroy();
      expect(document.body.classList.contains('ih-drawer-open')).toBe(false);
      expect(document.body.classList.contains('ih-drawer-collapsed')).toBe(false);
    });

    it('switches tabs and updates header title accordingly', () => {
      const drawer = new Drawer();
      drawer.mount();

      const shadow = drawer.getShadowRoot()!;
      const titleEl = shadow.getElementById('ih-panel-title');

      drawer.switchTab('trace');
      expect(titleEl?.textContent).toBe('Trace Wire Inspector');
      expect(shadow.getElementById('ih-tab-btn-trace')?.classList.contains('ih-rail-btn-active')).toBe(true);

      drawer.switchTab('logs');
      expect(titleEl?.textContent).toBe('System Logs');
      expect(shadow.getElementById('ih-tab-btn-logs')?.classList.contains('ih-rail-btn-active')).toBe(true);

      drawer.switchTab('info');
      expect(titleEl?.textContent).toBe('Artifact Info & Runtime');
      expect(shadow.getElementById('ih-tab-btn-info')?.classList.contains('ih-rail-btn-active')).toBe(true);

      drawer.switchTab('settings');
      expect(titleEl?.textContent).toBe('Settings & Themes');

      drawer.destroy();
    });

    it('closes on Escape key when not pinned, but remains open when pinned', () => {
      const drawer = new Drawer();
      drawer.mount();
      drawer.open();
      expect(drawer.isExpanded()).toBe(true);

      // Escape should close unpinned drawer
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      expect(drawer.isExpanded()).toBe(false);

      // Reopen and pin
      drawer.open();
      drawer.togglePin();
      expect(drawer.isExpanded()).toBe(true);

      // Escape should NOT close pinned drawer
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      expect(drawer.isExpanded()).toBe(true);

      // Unpin and press Escape -> closes
      drawer.togglePin();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      expect(drawer.isExpanded()).toBe(false);

      drawer.destroy();
    });

    it('updates trace inspector view when setSelectedStep is called', () => {
      const drawer = new Drawer();
      drawer.mount();
      drawer.switchTab('trace');

      drawer.setSelectedStep({ sequenceFlowId: 'flow_start_to_script', durationMs: 24 });
      expect(drawer.getSelectedStep()?.sequenceFlowId).toBe('flow_start_to_script');

      const shadow = drawer.getShadowRoot()!;
      const content = shadow.getElementById('ih-drawer-content');
      expect(content?.textContent).toContain('flow_start_to_script');
      expect(content?.textContent).toContain('24 ms');
      expect(content?.textContent).toContain('ORD-2026-9812');

      drawer.destroy();
    });

    it('applies light and dark theme mode overrides cleanly', () => {
      const drawer = new Drawer();
      drawer.mount();

      drawer.applyTheme('light');
      const shadow = drawer.getShadowRoot()!;
      expect(shadow.host.getAttribute('style')).toContain('--ih-bg-primary: #ffffff');

      drawer.applyTheme('dark');
      expect(shadow.host.getAttribute('style')).toBeNull();

      drawer.destroy();
    });

    it('toggles environment stripe and keepalive from settings view', () => {
      const drawer = new Drawer();
      drawer.mount();
      drawer.switchTab('settings');

      const shadow = drawer.getShadowRoot()!;
      const stripeCheckbox = shadow.getElementById('ih-pref-stripe') as HTMLInputElement | null;
      expect(stripeCheckbox).not.toBeNull();
      expect(stripeCheckbox?.checked).toBe(true);

      // Uncheck stripe
      stripeCheckbox!.checked = false;
      stripeCheckbox?.dispatchEvent(new Event('change'));

      expect(document.getElementById('ih-env-stripe')).toBeNull();

      // Check stripe again
      stripeCheckbox!.checked = true;
      stripeCheckbox?.dispatchEvent(new Event('change'));
      expect(document.getElementById('ih-env-stripe')).not.toBeNull();

      drawer.destroy();
    });
  });

  describe('TraceBadgeManager on BPMN Sequence Flow Arrows', () => {
    afterEach(() => {
      TraceBadgeManager.hideInlineTrace();
      document.body.innerHTML = '';
    });

    it('injects clickable envelope badges onto SVG sequence flow paths and handles click', () => {
      // Create SVG canvas with sequence flow path
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('width', '800');
      svg.setAttribute('height', '600');

      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.id = 'flow_101';
      path.setAttribute('class', 'sequenceFlow');
      path.setAttribute('data-element-type', 'sequenceFlow');
      // Straight segment > 35px
      path.setAttribute('d', 'M 100 100 L 300 100');
      svg.appendChild(path);
      document.body.appendChild(svg);

      const clickedSteps: Array<{ sequenceFlowId: string }> = [];
      TraceBadgeManager.init((stepInfo) => {
        clickedSteps.push(stepInfo);
      }, true);

      // Verify badge was injected inside the SVG
      const badge = document.getElementById('ih-badge-flow_101');
      expect(badge).not.toBeNull();
      expect(badge?.classList.contains('ih-trace-badge')).toBe(true);

      // Verify envelope rect and path inside badge
      const rect = badge?.querySelector('rect');
      const envelopeIcon = badge?.querySelector('path');
      expect(rect).not.toBeNull();
      expect(envelopeIcon).not.toBeNull();
      expect(rect?.getAttribute('fill')).toBe('#107e3e');

      // Click badge
      badge?.dispatchEvent(new MouseEvent('click', { bubbles: true }));

      expect(clickedSteps.length).toBe(1);
      expect(clickedSteps[0]?.sequenceFlowId).toBe('flow_101');

      // Idempotency check: scanAndInjectBadges again does not duplicate
      TraceBadgeManager.scanAndInjectBadges();
      const allBadges = document.querySelectorAll('#ih-badge-flow_101');
      expect(allBadges.length).toBe(1);
    });

    it('ignores SVG paths inside <defs> or without linear segments to prevent (0,0) jumps', () => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
      const hiddenPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      hiddenPath.id = 'template_flow';
      hiddenPath.setAttribute('class', 'sequenceFlow');
      hiddenPath.setAttribute('d', 'M 0 0 L 100 0');
      defs.appendChild(hiddenPath);
      svg.appendChild(defs);
      document.body.appendChild(svg);

      TraceBadgeManager.scanAndInjectBadges();
      expect(document.getElementById('ih-badge-template_flow')).toBeNull();
      expect(document.querySelectorAll('.ih-trace-badge').length).toBe(0);
    });

    it('prevents badge stacking and duplicate injection when bpmn-js outlines mutate on hover', () => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      
      // Simulate SAP CPI BPMN-js edge container
      const edgeGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      edgeGroup.id = 'BPMNEdge_SequenceFlow_4';
      edgeGroup.setAttribute('class', 'djs-element djs-connection');
      edgeGroup.setAttribute('data-element-id', 'SequenceFlow_4');

      const visualGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      visualGroup.setAttribute('class', 'djs-visual');

      const visualPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      visualPath.setAttribute('d', 'M 100 200 L 400 200');
      visualGroup.appendChild(visualPath);
      edgeGroup.appendChild(visualGroup);
      svg.appendChild(edgeGroup);
      document.body.appendChild(svg);

      // Initial scan
      TraceBadgeManager.scanAndInjectBadges();

      const badge = edgeGroup.querySelector('.ih-trace-badge');
      expect(badge).not.toBeNull();
      expect(badge?.id).toBe('ih-badge-SequenceFlow_4');
      expect(edgeGroup.querySelectorAll('.ih-trace-badge').length).toBe(1);

      // Simulate mouse hover: bpmn-js injects or mutates djs-outline path
      const outlinePath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      outlinePath.setAttribute('class', 'djs-outline');
      outlinePath.setAttribute('d', 'M 100 200 L 400 200');
      visualGroup.appendChild(outlinePath);

      // Repeated scans across multiple frames / hover events
      for (let i = 0; i < 20; i++) {
        TraceBadgeManager.scanAndInjectBadges();
      }

      // Must remain strictly 1 badge: NO stacking, NO nested badges
      const allBadgesOnEdge = edgeGroup.querySelectorAll('.ih-trace-badge');
      expect(allBadgesOnEdge.length).toBe(1);

      // Verify no badge was attached to the envelope icon path or outline path
      const outlineBadges = edgeGroup.querySelectorAll('.djs-outline .ih-trace-badge');
      expect(outlineBadges.length).toBe(0);
    });

    it('renders green envelope badges for success and red envelope badges for errors', () => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');

      // Successful flow
      const successEdge = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      successEdge.id = 'BPMNEdge_FlowSuccess';
      successEdge.setAttribute('class', 'djs-connection');
      const successPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      successPath.setAttribute('d', 'M 50 50 L 250 50');
      successEdge.appendChild(successPath);
      svg.appendChild(successEdge);

      // Failed flow
      const failedEdge = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      failedEdge.id = 'BPMNEdge_FlowFailed';
      failedEdge.setAttribute('class', 'djs-connection');
      const failedPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      failedPath.setAttribute('d', 'M 50 150 L 250 150');
      failedEdge.appendChild(failedPath);
      svg.appendChild(failedEdge);

      document.body.appendChild(svg);

      TraceBadgeManager.injectBadgeOnFlow(successPath, successEdge, { isError: false, stepId: 'FlowSuccess' });
      TraceBadgeManager.injectBadgeOnFlow(failedPath, failedEdge, { isError: true, stepId: 'FlowFailed' });

      const successBadge = document.getElementById('ih-badge-FlowSuccess');
      expect(successBadge).not.toBeNull();
      expect(successBadge?.classList.contains('ih-trace-badge-success')).toBe(true);
      expect(successBadge?.querySelector('rect')?.getAttribute('fill')).toBe('#107e3e');

      const failedBadge = document.getElementById('ih-badge-FlowFailed');
      expect(failedBadge).not.toBeNull();
      expect(failedBadge?.classList.contains('ih-trace-badge-error')).toBe(true);
      expect(failedBadge?.querySelector('rect')?.getAttribute('fill')).toBe('#d32f2f');
    });

    it('leaves native SAP UI5 BPMN step shapes unblocked and natively interactable', () => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');

      // Native SAP UI5 step shape
      const shapeGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      shapeGroup.id = 'BPMNShape_Activity_1';
      shapeGroup.setAttribute('class', 'djs-shape');
      const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      rect.setAttribute('x', '100');
      rect.setAttribute('y', '100');
      rect.setAttribute('width', '120');
      rect.setAttribute('height', '60');
      shapeGroup.appendChild(rect);
      svg.appendChild(shapeGroup);

      // Connecting flow
      const edge = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      edge.id = 'BPMNEdge_Flow_1';
      edge.setAttribute('class', 'djs-connection');
      const flowPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      flowPath.setAttribute('d', 'M 220 130 L 380 130');
      edge.appendChild(flowPath);
      svg.appendChild(edge);

      document.body.appendChild(svg);

      // Native SAP UI5 click listener on the step
      let nativeClicked = false;
      shapeGroup.addEventListener('click', () => {
        nativeClicked = true;
      });

      const traceClickedSteps: any[] = [];
      TraceBadgeManager.init((info) => {
        traceClickedSteps.push(info);
      });

      // Inject badge on sequence flow
      TraceBadgeManager.injectBadgeOnFlow(flowPath, edge, { stepId: 'Flow_1' });

      // Click the native SAP UI5 step shape directly
      shapeGroup.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

      // Native SAP UI5 click must have succeeded unblocked
      expect(nativeClicked).toBe(true);
      // Trace details must NOT have been triggered from clicking the shape
      expect(traceClickedSteps.length).toBe(0);

      // Now click the envelope badge on the sequence flow
      const badge = document.getElementById('ih-badge-Flow_1');
      badge?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

      // Trace details opened from envelope badge
      expect(traceClickedSteps.length).toBe(1);
      expect(traceClickedSteps[0].sequenceFlowId).toBe('Flow_1');
    });

    it('cleans up all envelope badges and attributes on hideInlineTrace', () => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      const edge = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      edge.id = 'BPMNEdge_Flow_Clean';
      edge.setAttribute('class', 'djs-connection');
      const flowPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      flowPath.setAttribute('d', 'M 100 100 L 300 100');
      edge.appendChild(flowPath);
      svg.appendChild(edge);
      document.body.appendChild(svg);

      TraceBadgeManager.injectBadgeOnFlow(flowPath, edge, { stepId: 'Flow_Clean' });
      expect(document.querySelectorAll('.ih-trace-badge').length).toBe(1);

      TraceBadgeManager.hideInlineTrace();
      expect(document.querySelectorAll('.ih-trace-badge').length).toBe(0);
      expect(edge.getAttribute('data-ih-badge-injected')).toBeNull();
    });

    it('robustly resolves step shapes using bpmn-js matrix transforms and prefers outgoing flows', () => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');

      // Step shape with standard bpmn-js matrix transform: matrix(1 0 0 1 200 150)
      const shapeGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      shapeGroup.id = 'BPMNShape_ServiceTask_1';
      shapeGroup.setAttribute('class', 'djs-shape');
      shapeGroup.setAttribute('transform', 'matrix(1 0 0 1 200 150)');
      const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      rect.setAttribute('x', '0');
      rect.setAttribute('y', '0');
      rect.setAttribute('width', '100');
      rect.setAttribute('height', '80');
      shapeGroup.appendChild(rect);
      svg.appendChild(shapeGroup);

      // Incoming flow from left (M 50 190 -> L 200 190)
      const inEdge = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      inEdge.id = 'BPMNEdge_Flow_In';
      inEdge.setAttribute('class', 'djs-connection');
      const inPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      inPath.setAttribute('d', 'M 50 190 L 200 190');
      inEdge.appendChild(inPath);
      svg.appendChild(inEdge);

      // Outgoing flow to right (M 300 190 -> L 450 190)
      const outEdge = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      outEdge.id = 'BPMNEdge_Flow_Out';
      outEdge.setAttribute('class', 'djs-connection');
      const outPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      outPath.setAttribute('d', 'M 300 190 L 450 190');
      outEdge.appendChild(outPath);
      svg.appendChild(outEdge);

      document.body.appendChild(svg);

      // Mark executed step for ServiceTask_1
      (TraceBadgeManager as any).markExecutedSteps(
        [
          {
            StepId: 'ServiceTask_1',
            ModelStepId: 'ServiceTask_1',
            StepStart: '/Date(1000)/',
            StepStop: '/Date(1025)/',
            Error: false,
          },
        ],
        'run-test-1'
      );

      // Shape must be highlighted but not have onclick handler
      expect(rect.classList.contains('ih-trace-active-step')).toBe(true);
      expect((shapeGroup as any).onclick).toBeFalsy();

      // Envelope badge must be attached to the OUTGOING flow, NOT the incoming flow
      expect(outEdge.querySelector('.ih-trace-badge')).not.toBeNull();
      expect(inEdge.querySelector('.ih-trace-badge')).toBeNull();
      expect(outEdge.getAttribute('data-ih-badge-injected')).toBe('true');
    });

    it('propagates error status on click and renders failed step details in drawer trace view', () => {
      const drawer = new Drawer();
      drawer.mount();
      drawer.switchTab('trace');

      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      const edge = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      edge.id = 'BPMNEdge_Flow_Error';
      edge.setAttribute('class', 'djs-connection');
      const flowPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      flowPath.setAttribute('d', 'M 100 100 L 300 100');
      edge.appendChild(flowPath);
      svg.appendChild(edge);
      document.body.appendChild(svg);

      let clickedInfo: any = null;
      TraceBadgeManager.init((stepInfo) => {
        clickedInfo = stepInfo;
        drawer.setSelectedStep(stepInfo);
      });

      // Inject error badge
      TraceBadgeManager.injectBadgeOnFlow(flowPath, edge, {
        stepId: 'Flow_Error',
        isError: true,
        durationMs: 42,
      });

      const badge = document.getElementById('ih-badge-Flow_Error');
      expect(badge).not.toBeNull();
      expect(badge?.classList.contains('ih-trace-badge-error')).toBe(true);

      // Click badge
      badge?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(clickedInfo).not.toBeNull();
      expect(clickedInfo.isError).toBe(true);
      expect(clickedInfo.sequenceFlowId).toBe('Flow_Error');

      // Verify drawer content shows FAILED and Failed Step
      const shadow = drawer.getShadowRoot()!;
      const content = shadow.getElementById('ih-drawer-content');
      expect(content?.textContent).toContain('FAILED');
      expect(content?.textContent).toContain('Failed Step');
      expect(content?.textContent).toContain('42 ms');

      drawer.destroy();
    });

    it('injects badge onto SVG parent and NEVER inside path when stepId resolves to standalone path element', () => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      const standalonePath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      standalonePath.id = 'BPMNEdge_DirectFlow';
      standalonePath.setAttribute('d', 'M 100 100 L 300 100');
      svg.appendChild(standalonePath);
      document.body.appendChild(svg);

      (TraceBadgeManager as any).markExecutedSteps(
        [
          {
            StepId: 'DirectFlow',
            ModelStepId: 'DirectFlow',
            Error: false,
          },
        ],
        'run-path-test'
      );

      const badge = document.getElementById('ih-badge-DirectFlow');
      expect(badge).not.toBeNull();
      // Crucial: badge must be in SVG, NOT inside the path element!
      expect(standalonePath.contains(badge)).toBe(false);
      expect(svg.contains(badge)).toBe(true);
      expect(standalonePath.children.length).toBe(0);
    });

    it('ignores hidden sequence flows (display: none or visibility: hidden)', () => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');

      // Hidden via style display: none
      const hiddenEdge1 = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      hiddenEdge1.id = 'BPMNEdge_Hidden_1';
      hiddenEdge1.setAttribute('class', 'djs-connection');
      hiddenEdge1.setAttribute('style', 'display: none;');
      const path1 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path1.setAttribute('d', 'M 50 50 L 250 50');
      hiddenEdge1.appendChild(path1);
      svg.appendChild(hiddenEdge1);

      // Hidden via visibility: hidden attribute
      const hiddenEdge2 = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      hiddenEdge2.id = 'BPMNEdge_Hidden_2';
      hiddenEdge2.setAttribute('class', 'djs-connection');
      const path2 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path2.setAttribute('d', 'M 50 150 L 250 150');
      path2.setAttribute('visibility', 'hidden');
      hiddenEdge2.appendChild(path2);
      svg.appendChild(hiddenEdge2);

      document.body.appendChild(svg);

      TraceBadgeManager.scanAndInjectBadges();

      expect(document.getElementById('ih-badge-Hidden_1')).toBeNull();
      expect(document.getElementById('ih-badge-Hidden_2')).toBeNull();
      expect(document.querySelectorAll('.ih-trace-badge').length).toBe(0);
    });

    it('resolves transform on parent shape container and handles single-argument translate(tx)', () => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');

      // Parent container has transform="translate(150)" (single-argument translate)
      const containerGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      containerGroup.setAttribute('class', 'djs-shape');
      containerGroup.setAttribute('transform', 'translate(150)');

      // Inner element has id
      const innerGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      innerGroup.id = 'BPMNShape_ParentTfTask';
      const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      rect.setAttribute('x', '0');
      rect.setAttribute('y', '50');
      rect.setAttribute('width', '100');
      rect.setAttribute('height', '80');
      innerGroup.appendChild(rect);
      containerGroup.appendChild(innerGroup);
      svg.appendChild(containerGroup);

      // Connecting flow starts at (250, 90) -> matching right edge of shape (150 + 100 = 250)
      const edge = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      edge.id = 'BPMNEdge_ParentTfFlow';
      edge.setAttribute('class', 'djs-connection');
      const flowPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      flowPath.setAttribute('d', 'M 250 90 L 400 90');
      edge.appendChild(flowPath);
      svg.appendChild(edge);
      document.body.appendChild(svg);

      (TraceBadgeManager as any).markExecutedSteps(
        [
          {
            StepId: 'ParentTfTask',
            ModelStepId: 'ParentTfTask',
            Error: false,
          },
        ],
        'run-parent-tf'
      );

      expect(rect.classList.contains('ih-trace-active-step')).toBe(true);
      expect(edge.querySelector('.ih-trace-badge')).not.toBeNull();
    });

    it('selects the closest connecting flow when multiple flows are within margin', () => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');

      // Shape at (100, 100) width 100 height 80 -> right edge at (200, 140)
      const shape = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      shape.id = 'BPMNShape_BranchTask';
      shape.setAttribute('class', 'djs-shape');
      const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      rect.setAttribute('x', '100');
      rect.setAttribute('y', '100');
      rect.setAttribute('width', '100');
      rect.setAttribute('height', '80');
      shape.appendChild(rect);
      svg.appendChild(shape);

      // Far flow (starts at (225, 140), dist = 25px) placed first in DOM
      const farEdge = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      farEdge.id = 'BPMNEdge_FarFlow';
      farEdge.setAttribute('class', 'djs-connection');
      const farPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      farPath.setAttribute('d', 'M 225 140 L 400 140');
      farEdge.appendChild(farPath);
      svg.appendChild(farEdge);

      // Close flow (starts directly at border (200, 140), dist = 0px) placed second in DOM
      const closeEdge = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      closeEdge.id = 'BPMNEdge_CloseFlow';
      closeEdge.setAttribute('class', 'djs-connection');
      const closePath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      closePath.setAttribute('d', 'M 200 140 L 400 140');
      closeEdge.appendChild(closePath);
      svg.appendChild(closeEdge);

      document.body.appendChild(svg);

      (TraceBadgeManager as any).markExecutedSteps(
        [
          {
            StepId: 'BranchTask',
            ModelStepId: 'BranchTask',
            Error: false,
          },
        ],
        'run-branch-test'
      );

      // Must pick CloseFlow because it is closest (dist 0 vs dist 25)
      expect(closeEdge.querySelector('.ih-trace-badge')).not.toBeNull();
      expect(farEdge.querySelector('.ih-trace-badge')).toBeNull();
    });

    it('injects badges on multiple standalone sequence flows in the same SVG without blocking each other', () => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      const path1 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path1.id = 'BPMNEdge_DirectFlow1';
      path1.setAttribute('d', 'M 100 100 L 300 100');
      svg.appendChild(path1);

      const path2 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path2.id = 'BPMNEdge_DirectFlow2';
      path2.setAttribute('d', 'M 100 200 L 300 200');
      svg.appendChild(path2);

      document.body.appendChild(svg);

      (TraceBadgeManager as any).markExecutedSteps(
        [
          { StepId: 'DirectFlow1', ModelStepId: 'DirectFlow1', Error: false },
          { StepId: 'DirectFlow2', ModelStepId: 'DirectFlow2', Error: false },
        ],
        'run-multi-standalone'
      );

      // Both standalone sequence flows must receive badges
      expect(document.getElementById('ih-badge-DirectFlow1')).not.toBeNull();
      expect(document.getElementById('ih-badge-DirectFlow2')).not.toBeNull();
      expect(path1.getAttribute('data-ih-badge-injected')).toBe('true');
      expect(path2.getAttribute('data-ih-badge-injected')).toBe('true');
      // SVG itself must NOT be falsely marked as a single injected badge container
      expect(svg.getAttribute('data-ih-badge-injected')).toBeNull();
    });

    it('ignores sequence flows when the parent SVG element itself is hidden', () => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('style', 'display: none;');

      const edge = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      edge.id = 'BPMNEdge_HiddenSvgFlow';
      edge.setAttribute('class', 'djs-connection');
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', 'M 100 100 L 300 100');
      edge.appendChild(path);
      svg.appendChild(edge);
      document.body.appendChild(svg);

      TraceBadgeManager.scanAndInjectBadges();
      expect(document.getElementById('ih-badge-HiddenSvgFlow')).toBeNull();
      expect(document.querySelectorAll('.ih-trace-badge').length).toBe(0);
    });

    it('discovers standalone path[id^="BPMNEdge_"] and path.djs-connection flows in scanAndInjectBadges', () => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');

      const path1 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path1.id = 'BPMNEdge_DirectStandalone';
      path1.setAttribute('d', 'M 100 100 L 300 100');
      svg.appendChild(path1);

      const path2 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path2.id = 'BPMNEdge_DirectConn';
      path2.setAttribute('class', 'djs-connection');
      path2.setAttribute('d', 'M 100 200 L 300 200');
      svg.appendChild(path2);

      document.body.appendChild(svg);

      TraceBadgeManager.scanAndInjectBadges();

      expect(document.getElementById('ih-badge-DirectStandalone')).not.toBeNull();
      expect(document.getElementById('ih-badge-DirectConn')).not.toBeNull();
      expect(path1.getAttribute('data-ih-badge-injected')).toBe('true');
      expect(path2.getAttribute('data-ih-badge-injected')).toBe('true');

      // Idempotency check: repeated scans must NOT duplicate badges
      TraceBadgeManager.scanAndInjectBadges();
      expect(document.querySelectorAll('#ih-badge-DirectStandalone').length).toBe(1);
      expect(document.querySelectorAll('#ih-badge-DirectConn').length).toBe(1);
    });

    it('connects step shape to standalone path[id^="BPMNEdge_"] flow during markExecutedSteps', () => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');

      // Step shape at (100, 100) width 100 height 80 -> right edge at (200, 140)
      const shape = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      shape.id = 'BPMNShape_ShapeTask1';
      shape.setAttribute('class', 'djs-shape');
      const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      rect.setAttribute('x', '100');
      rect.setAttribute('y', '100');
      rect.setAttribute('width', '100');
      rect.setAttribute('height', '80');
      shape.appendChild(rect);
      svg.appendChild(shape);

      // Standalone path starting right at the right edge of ShapeTask1
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.id = 'BPMNEdge_FlowConnectedToShape';
      path.setAttribute('d', 'M 200 140 L 350 140');
      svg.appendChild(path);

      document.body.appendChild(svg);

      (TraceBadgeManager as any).markExecutedSteps(
        [
          {
            StepId: 'ShapeTask1',
            ModelStepId: 'ShapeTask1',
            Error: false,
          },
        ],
        'run-shape-standalone'
      );

      // Envelope badge must be attached to the standalone flow
      expect(document.getElementById('ih-badge-FlowConnectedToShape')).not.toBeNull();
      expect(path.getAttribute('data-ih-badge-injected')).toBe('true');
    });

    it('safely handles step IDs with quotes, special characters, and hashes without DOMException', () => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');

      const edge = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      edge.id = 'BPMNEdge_Special_Flow';
      edge.setAttribute('class', 'djs-connection');
      edge.setAttribute('data-element-id', 'Special"Flow#1');
      const flowPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      flowPath.setAttribute('d', 'M 100 100 L 300 100');
      edge.appendChild(flowPath);
      svg.appendChild(edge);
      document.body.appendChild(svg);

      let clickedInfo: any = null;
      TraceBadgeManager.init((info) => {
        clickedInfo = info;
      });

      // Should not throw DOMException despite quotes and hashes in ID
      expect(() => {
        (TraceBadgeManager as any).markExecutedSteps(
          [
            {
              StepId: 'Special"Flow#1',
              ModelStepId: 'Special"Flow#1',
              Error: false,
            },
          ],
          'run-special-char'
        );
      }).not.toThrow();

      // Crucial: Badge MUST be injected on the edge
      const badge = edge.querySelector('.ih-trace-badge');
      expect(badge).not.toBeNull();
      expect(edge.getAttribute('data-ih-badge-injected')).toBe('true');

      // Crucial: Clicking the badge delivers the exact step ID with quotes
      badge?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(clickedInfo).not.toBeNull();
      expect(clickedInfo.sequenceFlowId).toBe('Special"Flow#1');

      // Crucial: Idempotency check with special characters - running markExecutedSteps again does not duplicate
      (TraceBadgeManager as any).markExecutedSteps(
        [
          {
            StepId: 'Special"Flow#1',
            ModelStepId: 'Special"Flow#1',
            Error: false,
          },
        ],
        'run-special-char'
      );
      expect(edge.querySelectorAll('.ih-trace-badge').length).toBe(1);
    });

    it('resolves step shapes with quotes in data-element-id and attaches badge to outgoing flow', () => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');

      // Shape with quotes in data-element-id
      const shape = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      shape.setAttribute('class', 'djs-shape');
      shape.setAttribute('data-element-id', 'Task"With"Quotes#sub');
      const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      rect.setAttribute('x', '100');
      rect.setAttribute('y', '100');
      rect.setAttribute('width', '100');
      rect.setAttribute('height', '80');
      shape.appendChild(rect);
      svg.appendChild(shape);

      // Outgoing flow starting at (200, 140)
      const edge = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      edge.id = 'BPMNEdge_QuoteOutgoing';
      edge.setAttribute('class', 'djs-connection');
      const flowPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      flowPath.setAttribute('d', 'M 200 140 L 350 140');
      edge.appendChild(flowPath);
      svg.appendChild(edge);
      document.body.appendChild(svg);

      (TraceBadgeManager as any).markExecutedSteps(
        [
          {
            StepId: 'Task"With"Quotes#sub',
            ModelStepId: 'Task"With"Quotes#sub',
            Error: false,
          },
        ],
        'run-shape-quote'
      );

      expect(rect.classList.contains('ih-trace-active-step')).toBe(true);
      expect(edge.querySelector('.ih-trace-badge')).not.toBeNull();
    });

    it('ignores SVG sequence flows inside <symbol> definitions', () => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      const symbol = document.createElementNS('http://www.w3.org/2000/svg', 'symbol');
      symbol.id = 'symbol_template';
      const hiddenPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      hiddenPath.id = 'symbol_flow';
      hiddenPath.setAttribute('class', 'sequenceFlow');
      hiddenPath.setAttribute('d', 'M 100 100 L 300 100');
      symbol.appendChild(hiddenPath);
      svg.appendChild(symbol);
      document.body.appendChild(svg);

      TraceBadgeManager.scanAndInjectBadges();
      expect(document.getElementById('ih-badge-symbol_flow')).toBeNull();
      expect(document.querySelectorAll('.ih-trace-badge').length).toBe(0);
    });

    it('calculates duration correctly from ISO timestamp strings', () => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      const edge = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      edge.id = 'BPMNEdge_FlowIsoTime';
      edge.setAttribute('class', 'djs-connection');
      const flowPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      flowPath.setAttribute('d', 'M 100 100 L 300 100');
      edge.appendChild(flowPath);
      svg.appendChild(edge);
      document.body.appendChild(svg);

      let clickedDuration: number | undefined;
      TraceBadgeManager.init((info) => {
        clickedDuration = info.durationMs;
      });

      (TraceBadgeManager as any).markExecutedSteps(
        [
          {
            StepId: 'FlowIsoTime',
            ModelStepId: 'FlowIsoTime',
            StepStart: '2026-11-23T00:52:00.100Z',
            StepStop: '2026-11-23T00:52:00.142Z',
            Error: false,
          },
        ],
        'run-iso-test'
      );

      const badge = document.getElementById('ih-badge-FlowIsoTime');
      expect(badge).not.toBeNull();
      badge?.dispatchEvent(new MouseEvent('click', { bubbles: true }));

      expect(clickedDuration).toBe(42);
    });

    it('assigns deterministic coordinate-based badge ID for anonymous sequence flows without IDs', () => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      const anonPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      anonPath.setAttribute('class', 'sequenceFlow');
      anonPath.setAttribute('d', 'M 100 300 L 300 300');
      svg.appendChild(anonPath);
      document.body.appendChild(svg);

      TraceBadgeManager.scanAndInjectBadges();

      // Expected midpoint is (200, 300) -> ih-badge-flow_200_300
      const badge = document.getElementById('ih-badge-flow_200_300');
      expect(badge).not.toBeNull();
      expect(anonPath.getAttribute('data-ih-badge-injected')).toBe('true');

      // Idempotency check: rescanning does not duplicate
      TraceBadgeManager.scanAndInjectBadges();
      expect(document.querySelectorAll('#ih-badge-flow_200_300').length).toBe(1);
    });

    it('resets onBadgeClick callback on destroy()', () => {
      let clickCount = 0;
      TraceBadgeManager.init(() => {
        clickCount++;
      });

      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      const edge = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      edge.id = 'BPMNEdge_DestroyTest';
      edge.setAttribute('class', 'djs-connection');
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', 'M 100 100 L 300 100');
      edge.appendChild(path);
      svg.appendChild(edge);
      document.body.appendChild(svg);

      TraceBadgeManager.injectBadgeOnFlow(path, edge, { stepId: 'DestroyTest' });
      const badge = document.getElementById('ih-badge-DestroyTest');
      badge?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(clickCount).toBe(1);

      // Call destroy
      TraceBadgeManager.destroy();

      // Re-inject badge and click: onBadgeClick should now be null
      TraceBadgeManager.injectBadgeOnFlow(path, edge, { stepId: 'DestroyTest' });
      const badge2 = document.getElementById('ih-badge-DestroyTest');
      badge2?.dispatchEvent(new MouseEvent('click', { bubbles: true }));

      expect(clickCount).toBe(1); // unchanged
    });

    it('ignores detached SVG paths that are not connected to the document', () => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      const detachedPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      detachedPath.id = 'BPMNEdge_Detached';
      detachedPath.setAttribute('d', 'M 100 100 L 300 100');
      svg.appendChild(detachedPath);
      // Notice: svg is NOT appended to document.body (detached)

      TraceBadgeManager.injectBadgeOnFlow(detachedPath, undefined, { stepId: 'Detached' });
      expect(document.getElementById('ih-badge-Detached')).toBeNull();
      expect(svg.querySelector('.ih-trace-badge')).toBeNull();
    });

    it('cleans up window keydown listener on TraceModal.hide() without leaking listeners', async () => {
      const fetchSpy = vi.spyOn(CpiApiClient, 'fetch').mockResolvedValue({ d: { results: [] } } as any);
      const removeSpy = vi.spyOn(window, 'removeEventListener');
      await TraceModal.show({
        step: { StepId: 'ModalTest', ModelStepId: 'ModalTest', ChildCount: 1 },
        runId: 'run-modal',
        allSteps: [{ StepId: 'ModalTest', ModelStepId: 'ModalTest', ChildCount: 1 }],
      });
      expect(document.getElementById('ih-trace-modal-root')).not.toBeNull();

      TraceModal.hide();
      expect(document.getElementById('ih-trace-modal-root')).toBeNull();
      expect(removeSpy).toHaveBeenCalledWith('keydown', expect.any(Function));
      removeSpy.mockRestore();
      fetchSpy.mockRestore();
    });

    it('disables Prev/Next step buttons properly in TraceModal when current step is not in allSteps', async () => {
      const fetchSpy = vi.spyOn(CpiApiClient, 'fetch').mockResolvedValue({ d: { results: [] } } as any);
      await TraceModal.show({
        step: { StepId: 'OrphanStep', ModelStepId: 'OrphanStep', ChildCount: 99 },
        runId: 'run-orphan',
        allSteps: [{ StepId: 'Step1', ModelStepId: 'Step1', ChildCount: 1 }],
      });

      const modalHost = document.getElementById('ih-trace-modal-root');
      expect(modalHost?.shadowRoot).not.toBeNull();
      const prevBtn = modalHost?.shadowRoot?.querySelector('#ih-modal-btn-prev') as HTMLButtonElement | null;
      const nextBtn = modalHost?.shadowRoot?.querySelector('#ih-modal-btn-next') as HTMLButtonElement | null;

      expect(prevBtn?.disabled).toBe(true);
      expect(nextBtn?.disabled).toBe(true);

      TraceModal.hide();
      fetchSpy.mockRestore();
    });

    it('switches to properties tab when navigating from an error step to a non-error step in TraceModal', async () => {
      const fetchSpy = vi.spyOn(CpiApiClient, 'fetch').mockResolvedValue({
        d: { results: [{ Name: 'Prop1', Value: 'Val1' }] },
      } as any);

      const step1 = { StepId: 'Step1', ModelStepId: 'Step1', ChildCount: 1, Error: false };
      const step2 = { StepId: 'Step2', ModelStepId: 'Step2', ChildCount: 2, Error: '<fault>Step2 failed</fault>' };

      await TraceModal.show({
        step: step2,
        runId: 'run-switch-tab',
        allSteps: [step1, step2],
      });

      const modalHost = document.getElementById('ih-trace-modal-root');
      expect(modalHost?.shadowRoot).not.toBeNull();

      // Click the Error tab button on step 2
      const errorTabBtn = modalHost?.shadowRoot?.querySelector('button[data-tab="error"]') as HTMLButtonElement | null;
      expect(errorTabBtn).not.toBeNull();
      errorTabBtn?.dispatchEvent(new MouseEvent('click', { bubbles: true }));

      // Verify error tab content is displayed with escaped HTML
      const contentEl = modalHost?.shadowRoot?.querySelector('#ih-modal-tab-content');
      expect(contentEl?.innerHTML).toContain('&lt;fault&gt;Step2 failed&lt;/fault&gt;');
      expect(contentEl?.querySelector('fault')).toBeNull(); // Not parsed as HTML tag

      // Navigate to Prev Step (which has Error: false)
      const prevBtn = modalHost?.shadowRoot?.querySelector('#ih-modal-btn-prev') as HTMLButtonElement | null;
      prevBtn?.dispatchEvent(new MouseEvent('click', { bubbles: true }));

      // Modal should automatically reset activeTab to 'properties'
      const propsTabBtn = modalHost?.shadowRoot?.querySelector('button[data-tab="properties"]') as HTMLButtonElement | null;
      expect(propsTabBtn?.classList.contains('ih-active')).toBe(true);
      expect(modalHost?.shadowRoot?.querySelector('button[data-tab="error"]')).toBeNull();

      TraceModal.hide();
      fetchSpy.mockRestore();
    });

    it('escapes special HTML characters in stepName in TraceModal dialog title area', async () => {
      const fetchSpy = vi.spyOn(CpiApiClient, 'fetch').mockResolvedValue({ d: { results: [] } } as any);
      await TraceModal.show({
        step: { StepId: '<XSS"Step&>', ModelStepId: '<XSS"Step&>', ChildCount: 1 },
        runId: 'run-xss-step',
        allSteps: [{ StepId: '<XSS"Step&>', ModelStepId: '<XSS"Step&>', ChildCount: 1 }],
      });

      const modalHost = document.getElementById('ih-trace-modal-root');
      const badge = modalHost?.shadowRoot?.querySelector('.ih-modal-step-badge');
      expect(badge?.textContent).toBe('<XSS"Step&>');
      expect(badge?.innerHTML).toContain('&lt;XSS');
      expect(modalHost?.shadowRoot?.querySelector('XSS')).toBeNull();

      TraceModal.hide();
      fetchSpy.mockRestore();
    });

    it('normalizes protocol-relative double slashes in CpiApiClient.fetch to clean origin-relative path', async () => {
      let requestedUrl = '';
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input: any) => {
        requestedUrl = typeof input === 'string' ? input : input.url;
        return Promise.resolve(
          new Response(JSON.stringify({ success: true }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        );
      });

      // Request starting with double-slash relative path
      await CpiApiClient.fetch('//odata/api/v1/TestEndpoint?$format=json');
      expect(requestedUrl).toBe('/odata/api/v1/TestEndpoint?$format=json');

      fetchSpy.mockRestore();
    });

    it('renders green envelope badge for success and red for failure, opening popup on click', () => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');

      const successEdge = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      successEdge.id = 'BPMNEdge_SuccessFlow';
      successEdge.setAttribute('class', 'djs-connection');
      const sPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      sPath.setAttribute('d', 'M 100 100 L 250 100');
      successEdge.appendChild(sPath);
      svg.appendChild(successEdge);

      const errorEdge = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      errorEdge.id = 'BPMNEdge_ErrorFlow';
      errorEdge.setAttribute('class', 'djs-connection');
      const ePath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      ePath.setAttribute('d', 'M 100 200 L 250 200');
      errorEdge.appendChild(ePath);
      svg.appendChild(errorEdge);

      document.body.appendChild(svg);

      (TraceBadgeManager as any).markExecutedSteps(
        [
          { StepId: 'SuccessFlow', ModelStepId: 'SuccessFlow', Error: false, ChildCount: 1 },
          { StepId: 'ErrorFlow', ModelStepId: 'ErrorFlow', Error: true, ChildCount: 2 },
        ],
        'run-status-colors'
      );

      const successBadge = document.getElementById('ih-badge-SuccessFlow');
      const errorBadge = document.getElementById('ih-badge-ErrorFlow');

      expect(successBadge).not.toBeNull();
      expect(errorBadge).not.toBeNull();

      expect(successBadge?.classList.contains('ih-trace-badge-success')).toBe(true);
      expect(errorBadge?.classList.contains('ih-trace-badge-error')).toBe(true);

      const sRect = successBadge?.querySelector('rect');
      const eRect = errorBadge?.querySelector('rect');
      expect(sRect?.getAttribute('fill')).toBe('#107e3e');
      expect(eRect?.getAttribute('fill')).toBe('#d32f2f');

      // Envelope icon exists inside both badges
      expect(successBadge?.querySelector('path.ih-envelope-icon')).not.toBeNull();
      expect(errorBadge?.querySelector('path.ih-envelope-icon')).not.toBeNull();

      // Clicking error badge opens TraceModal popup
      const fetchSpy = vi.spyOn(CpiApiClient, 'fetch').mockResolvedValue({ d: { results: [] } } as any);
      errorBadge?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      const modalHost = document.getElementById('ih-trace-modal-root');
      expect(modalHost).not.toBeNull();
      TraceModal.hide();
      fetchSpy.mockRestore();
    });

    it('ensures native SAP UI5 BPMN step shapes remain unblocked and natively clickable', () => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');

      const shape = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      shape.setAttribute('class', 'djs-shape');
      shape.setAttribute('data-element-id', 'NativeStep_1');
      const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      rect.setAttribute('x', '100');
      rect.setAttribute('y', '100');
      rect.setAttribute('width', '100');
      rect.setAttribute('height', '80');
      shape.appendChild(rect);
      svg.appendChild(shape);

      const edge = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      edge.id = 'BPMNEdge_NativeOutgoing';
      edge.setAttribute('class', 'djs-connection');
      const flowPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      flowPath.setAttribute('d', 'M 200 140 L 350 140');
      edge.appendChild(flowPath);
      svg.appendChild(edge);
      document.body.appendChild(svg);

      let nativeStepClicked = false;
      shape.addEventListener('click', () => {
        nativeStepClicked = true;
      });

      (TraceBadgeManager as any).markExecutedSteps(
        [{ StepId: 'NativeStep_1', ModelStepId: 'NativeStep_1', Error: false }],
        'run-native-click'
      );

      // Verify shape is highlighted with trace active class but has no click-blocking overlay
      expect(rect.classList.contains('ih-trace-active-step')).toBe(true);
      expect(shape.querySelector('.ih-trace-badge')).toBeNull();

      // Trigger native click on the shape: native handler must execute cleanly
      rect.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(nativeStepClicked).toBe(true);
    });

    it('deduplicates badges so exactly 1 badge is rendered per sequence flow upon repeated scans and hovers', () => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      const edge = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      edge.id = 'BPMNEdge_DedupFlow';
      edge.setAttribute('class', 'djs-connection');
      const flowPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      flowPath.setAttribute('d', 'M 100 100 L 300 100');
      edge.appendChild(flowPath);
      svg.appendChild(edge);
      document.body.appendChild(svg);

      // Repeated markExecutedSteps calls
      (TraceBadgeManager as any).markExecutedSteps(
        [{ StepId: 'DedupFlow', ModelStepId: 'DedupFlow', Error: false }],
        'run-dedup'
      );
      (TraceBadgeManager as any).markExecutedSteps(
        [{ StepId: 'DedupFlow', ModelStepId: 'DedupFlow', Error: false }],
        'run-dedup'
      );

      // Repeated scanAndInjectBadges calls
      TraceBadgeManager.scanAndInjectBadges();
      TraceBadgeManager.scanAndInjectBadges();

      // Repeated hover events on the sequence flow
      flowPath.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
      flowPath.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
      TraceBadgeManager.scanAndInjectBadges();

      const badges = document.querySelectorAll('.ih-trace-badge');
      expect(badges.length).toBe(1);
      expect(edge.querySelectorAll('.ih-trace-badge').length).toBe(1);
    });

    it('ignores SVG sequence flows inside <clipPath>, <pattern>, and <mask> definitions', () => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');

      const clip = document.createElementNS('http://www.w3.org/2000/svg', 'clipPath');
      clip.id = 'clip_def';
      const clipPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      clipPath.id = 'clip_flow';
      clipPath.setAttribute('class', 'sequenceFlow');
      clipPath.setAttribute('d', 'M 0 0 L 100 100');
      clip.appendChild(clipPath);
      svg.appendChild(clip);

      const pattern = document.createElementNS('http://www.w3.org/2000/svg', 'pattern');
      pattern.id = 'pat_def';
      const patPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      patPath.id = 'pat_flow';
      patPath.setAttribute('class', 'sequenceFlow');
      patPath.setAttribute('d', 'M 0 0 L 100 100');
      pattern.appendChild(patPath);
      svg.appendChild(pattern);

      const mask = document.createElementNS('http://www.w3.org/2000/svg', 'mask');
      mask.id = 'mask_def';
      const maskPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      maskPath.id = 'mask_flow';
      maskPath.setAttribute('class', 'sequenceFlow');
      maskPath.setAttribute('d', 'M 0 0 L 100 100');
      mask.appendChild(maskPath);
      svg.appendChild(mask);

      document.body.appendChild(svg);

      TraceBadgeManager.scanAndInjectBadges();
      expect(document.querySelectorAll('.ih-trace-badge').length).toBe(0);
    });

    it('cleanly removes all badges, highlights, and modal when hideInlineTrace() is called', async () => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      const edge = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      edge.id = 'BPMNEdge_LifecycleFlow';
      edge.setAttribute('class', 'djs-connection');
      const flowPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      flowPath.setAttribute('d', 'M 100 100 L 300 100');
      edge.appendChild(flowPath);
      svg.appendChild(edge);
      document.body.appendChild(svg);

      (TraceBadgeManager as any).markExecutedSteps(
        [{ StepId: 'LifecycleFlow', ModelStepId: 'LifecycleFlow', Error: false }],
        'run-lifecycle'
      );

      expect(document.getElementById('ih-badge-LifecycleFlow')).not.toBeNull();
      expect(flowPath.classList.contains('ih-trace-flow-active')).toBe(true);

      // Open modal
      const fetchSpy = vi.spyOn(CpiApiClient, 'fetch').mockResolvedValue({ d: { results: [] } } as any);
      await TraceModal.show({
        step: { StepId: 'LifecycleFlow', ModelStepId: 'LifecycleFlow', ChildCount: 1 },
        runId: 'run-lifecycle',
        allSteps: [{ StepId: 'LifecycleFlow', ModelStepId: 'LifecycleFlow', ChildCount: 1 }],
      });
      expect(document.getElementById('ih-trace-modal-root')).not.toBeNull();

      // Deactivate inline trace
      TraceBadgeManager.hideInlineTrace();

      expect(document.getElementById('ih-badge-LifecycleFlow')).toBeNull();
      expect(document.querySelectorAll('.ih-trace-badge').length).toBe(0);
      expect(flowPath.classList.contains('ih-trace-flow-active')).toBe(false);
      expect(document.getElementById('ih-trace-modal-root')).toBeNull();
      fetchSpy.mockRestore();
    });

    it('ignores SVG sequence flows inside <marker> definitions', () => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      const marker = document.createElementNS('http://www.w3.org/2000/svg', 'marker');
      marker.id = 'arrowhead';
      const markerPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      markerPath.id = 'marker_flow';
      markerPath.setAttribute('class', 'sequenceFlow');
      markerPath.setAttribute('d', 'M 0 0 L 10 5 L 0 10 Z');
      marker.appendChild(markerPath);
      svg.appendChild(marker);
      document.body.appendChild(svg);

      TraceBadgeManager.scanAndInjectBadges();
      expect(document.getElementById('ih-badge-marker_flow')).toBeNull();
      expect(document.querySelectorAll('.ih-trace-badge').length).toBe(0);
    });

    it('ignores bpmn-js invisible hit areas (.djs-hit) during proximity flow search', () => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');

      const shape = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      shape.setAttribute('class', 'djs-shape');
      shape.setAttribute('data-element-id', 'Task_Hit_Test');
      const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      rect.setAttribute('x', '100');
      rect.setAttribute('y', '100');
      rect.setAttribute('width', '100');
      rect.setAttribute('height', '80');
      shape.appendChild(rect);
      svg.appendChild(shape);

      const edge = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      edge.id = 'BPMNEdge_HitEdge';
      edge.setAttribute('class', 'djs-connection');

      // Add invisible hit path
      const hitPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      hitPath.setAttribute('class', 'djs-hit');
      hitPath.setAttribute('d', 'M 200 140 L 350 140');
      edge.appendChild(hitPath);

      // Add visual path
      const visualGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      visualGroup.setAttribute('class', 'djs-visual');
      const visualPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      visualPath.setAttribute('d', 'M 200 140 L 350 140');
      visualGroup.appendChild(visualPath);
      edge.appendChild(visualGroup);

      svg.appendChild(edge);
      document.body.appendChild(svg);

      (TraceBadgeManager as any).markExecutedSteps(
        [{ StepId: 'Task_Hit_Test', ModelStepId: 'Task_Hit_Test', Error: false }],
        'run-hit-test'
      );

      // Badge must be placed on visual flow, NOT on djs-hit
      expect(hitPath.getAttribute('data-ih-badge-injected')).toBeNull();
      expect(visualPath.getAttribute('data-ih-badge-injected')).toBe('true');
    });

    it('detects gateway diamond polygon shapes and attaches badge to outgoing flow', () => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');

      // Gateway diamond shape: polygon with points forming diamond
      const gateway = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      gateway.setAttribute('class', 'djs-shape');
      gateway.setAttribute('data-element-id', 'ExclusiveGateway_1');
      const polygon = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
      polygon.setAttribute('points', '150,100 200,125 150,150 100,125');
      gateway.appendChild(polygon);
      svg.appendChild(gateway);

      // Outgoing flow starting near right corner of diamond (200, 125)
      const edge = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      edge.id = 'BPMNEdge_GatewayOutgoing';
      edge.setAttribute('class', 'djs-connection');
      const flowPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      flowPath.setAttribute('d', 'M 200 125 L 350 125');
      edge.appendChild(flowPath);
      svg.appendChild(edge);
      document.body.appendChild(svg);

      (TraceBadgeManager as any).markExecutedSteps(
        [{ StepId: 'ExclusiveGateway_1', ModelStepId: 'ExclusiveGateway_1', Error: false }],
        'run-gw-test'
      );

      expect(edge.querySelector('.ih-trace-badge')).not.toBeNull();
    });

    it('matches exact step by ChildCount when multiple loop iterations share the same ModelStepId', () => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      const edge = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      edge.id = 'BPMNEdge_LoopFlow';
      edge.setAttribute('class', 'djs-connection');
      const flowPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      flowPath.setAttribute('d', 'M 100 100 L 250 100');
      edge.appendChild(flowPath);
      svg.appendChild(edge);
      document.body.appendChild(svg);

      // Simulate a loop where activeSteps has multiple iterations of LoopStep
      const iteration1 = { StepId: 'LoopStep', ModelStepId: 'LoopStep', ChildCount: 1, Error: false };
      const iteration2 = { StepId: 'LoopStep', ModelStepId: 'LoopStep', ChildCount: 2, Error: false };
      (TraceBadgeManager as any).activeSteps = [iteration1, iteration2];
      (TraceBadgeManager as any).activeRunId = 'run-loop';

      // Inject badge for iteration 2
      TraceBadgeManager.injectBadgeOnFlow(flowPath, edge, {
        stepId: 'LoopStep',
        childCount: 2,
        isError: false,
      });

      const badge = edge.querySelector('.ih-trace-badge') as SVGElement | null;
      expect(badge).not.toBeNull();

      // Click badge and verify modal is opened with iteration 2, not iteration 1
      const showSpy = vi.spyOn(TraceModal, 'show').mockImplementation(() => Promise.resolve());
      badge?.dispatchEvent(new MouseEvent('click', { bubbles: true }));

      expect(showSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          step: expect.objectContaining({ ChildCount: 2, ModelStepId: 'LoopStep' }),
        })
      );
      showSpy.mockRestore();
    });

    it('cancels showInlineTrace if deactivated or superseded while async OData fetch is in progress', async () => {
      let resolveRunId: (val: any) => void;
      const runIdPromise = new Promise((resolve) => {
        resolveRunId = resolve;
      });

      vi.spyOn(CpiApiClient, 'fetch').mockImplementation((url: string) => {
        if (url.includes('MessageProcessingLogRuns')) {
          return runIdPromise as Promise<any>;
        }
        return Promise.resolve({ d: { results: [] } } as any);
      });

      // Start activating inline trace for message A
      const activationPromise = TraceBadgeManager.showInlineTrace('msg-A');

      // Before fetch resolves, user deactivates inline trace
      TraceBadgeManager.hideInlineTrace();

      // Now fetch finishes
      resolveRunId!({ d: { results: [{ Id: 'run-A' }] } });
      const ok = await activationPromise;

      // Must abort cleanly without marking diagram
      expect(ok).toBe(false);
      expect(document.querySelectorAll('.ih-trace-badge').length).toBe(0);
      vi.restoreAllMocks();
    });

    it('discards stale out-of-order tab responses when rapidly switching tabs or steps in TraceModal', async () => {
      let resolveSlowProps: (val: any) => void;
      const slowPropsPromise = new Promise((resolve) => {
        resolveSlowProps = resolve;
      });

      vi.spyOn(CpiApiClient, 'fetch').mockImplementation((url: string) => {
        if (url.includes('TraceMessages?$format=json')) {
          return Promise.resolve({ d: { results: [{ TraceId: '123' }] } } as any);
        }
        if (url.includes('ExchangeProperties')) {
          // Slow properties response
          return slowPropsPromise as Promise<any>;
        }
        return Promise.resolve({ d: { results: [] } } as any);
      });

      const step = { StepId: 'RaceStep', ModelStepId: 'RaceStep', ChildCount: 1 };
      const showPromise = TraceModal.show({
        step,
        runId: 'run-race',
        allSteps: [step],
      });

      // Allow mount to happen synchronously while properties fetch remains pending
      await new Promise((r) => setTimeout(r, 0));

      const modalHost = document.getElementById('ih-trace-modal-root');
      expect(modalHost?.shadowRoot).not.toBeNull();

      // Modal started loading 'properties'. Now immediately switch to 'info' tab
      const infoTabBtn = modalHost?.shadowRoot?.querySelector('button[data-tab="info"]') as HTMLButtonElement | null;
      infoTabBtn?.dispatchEvent(new MouseEvent('click', { bubbles: true }));

      // Info tab renders table immediately
      const contentEl = modalHost?.shadowRoot?.querySelector('#ih-modal-tab-content');
      expect(contentEl?.innerHTML).toContain('ModelStepId');

      // Now the slow properties response finishes late
      resolveSlowProps!({
        d: { results: [{ Name: 'StaleProp', Value: 'StaleVal' }] },
      });
      await showPromise;
      await new Promise((r) => setTimeout(r, 10));

      // Info table must NOT have been overwritten by stale Properties response!
      expect(contentEl?.innerHTML).toContain('ModelStepId');
      expect(contentEl?.innerHTML).not.toContain('StaleProp');

      TraceModal.hide();
      vi.restoreAllMocks();
    });

    it('safely handles null and undefined values in TraceModal.escapeHtml without throwing', () => {
      const escape = (TraceModal as any).escapeHtml;
      expect(escape(null)).toBe('');
      expect(escape(undefined)).toBe('');
      expect(escape(0)).toBe('0');
      expect(escape(false)).toBe('false');
      expect(escape('<test>')).toBe('&lt;test&gt;');
    });
  });

  describe('Milestone 1: Flow Navigation Action Buttons & Decoupling', () => {
    it('open() posts apply-changes to window instead of directly invoking sap global', () => {
      const postMessageSpy = vi.spyOn(window, 'postMessage');
      const drawer = new Drawer();
      drawer.mount();

      drawer.open();

      const applyCall = postMessageSpy.mock.calls.find((call) => {
        const msg = call[0];
        return msg && msg.source === 'integration-helper-content' && msg.action === 'apply-changes';
      });

      expect(applyCall).toBeDefined();
      expect(applyCall![1]).toBe('*');

      drawer.destroy();
    });

    it('renders flow action buttons and handles navigation clicks for active flow', () => {
      const url =
        'https://my-tenant.integrationsuite.cfapps.eu10.hana.ondemand.com/shell/design/contentpackage/CustomerPkg/integrationflows/BillingFlow';
      (window as unknown as { location: unknown }).location = new URL(url);

      const openSpy = vi.spyOn(window, 'open').mockReturnValue({} as Window);

      const drawer = new Drawer();
      drawer.mount();

      const shadow = drawer.getShadowRoot()!;
      const flowBar = shadow.getElementById('ih-flow-actions-bar');
      expect(flowBar).not.toBeNull();
      expect(flowBar?.classList.contains('ih-hidden')).toBe(false);

      const monitorBtn = shadow.getElementById('ih-btn-nav-monitor-messages') as HTMLButtonElement;
      const contentBtn = shadow.getElementById('ih-btn-nav-manage-content') as HTMLButtonElement;
      expect(monitorBtn).not.toBeNull();
      expect(contentBtn).not.toBeNull();
      expect(monitorBtn.title).toContain('BillingFlow');
      expect(contentBtn.title).toContain('BillingFlow');

      // Click Monitor button
      monitorBtn.click();
      expect(openSpy).toHaveBeenCalledTimes(1);
      const call0 = openSpy.mock.calls[0];
      expect(call0).toBeDefined();
      const monitorUrl = call0![0] as string;
      expect(monitorUrl).toContain('/shell/monitoring/Messages/');
      expect(monitorUrl).toContain(
        encodeURIComponent(
          JSON.stringify({
            status: 'ALL',
            packageId: 'ALL',
            artifactIds: ['BillingFlow'],
            type: 'ALL',
            time: 'PASTHOUR',
          })
        )
      );

      // Click Manage Content button
      contentBtn.click();
      expect(openSpy).toHaveBeenCalledTimes(2);
      const call1 = openSpy.mock.calls[1];
      expect(call1).toBeDefined();
      const contentUrl = call1![0] as string;
      expect(contentUrl).toContain('/shell/monitoring/Artifacts/');
      expect(contentUrl).toContain(
        encodeURIComponent(
          JSON.stringify({
            artifact: 'BillingFlow',
          })
        )
      );

      drawer.destroy();
    });

    it('hides flow action bar when no active artifact is present', () => {
      const url = 'https://my-tenant.integrationsuite.cfapps.eu10.hana.ondemand.com/shell/monitoring/Messages';
      (window as unknown as { location: unknown }).location = new URL(url);

      const drawer = new Drawer();
      drawer.mount();

      const shadow = drawer.getShadowRoot()!;
      const flowBar = shadow.getElementById('ih-flow-actions-bar');
      expect(flowBar?.classList.contains('ih-hidden')).toBe(true);

      drawer.destroy();
    });

    it('populates Jump menu with current flow actions when artifact is active', () => {
      const url =
        'https://my-tenant.integrationsuite.cfapps.eu10.hana.ondemand.com/shell/design/contentpackage/CustomerPkg/integrationflows/BillingFlow';
      (window as unknown as { location: unknown }).location = new URL(url);

      const openSpy = vi.spyOn(window, 'open').mockReturnValue({} as Window);

      const drawer = new Drawer();
      drawer.mount();

      const shadow = drawer.getShadowRoot()!;
      const jumpRailBtn = shadow.getElementById('ih-tab-btn-jump') as HTMLButtonElement;
      expect(jumpRailBtn).not.toBeNull();

      // Open Jump Menu
      jumpRailBtn.click();

      const jumpMenu = shadow.getElementById('ih-jump-popover');
      expect(jumpMenu).not.toBeNull();

      const monitorFlowBtn = shadow.getElementById('ih-jump-monitor-flow') as HTMLButtonElement;
      const manageFlowBtn = shadow.getElementById('ih-jump-manage-flow') as HTMLButtonElement;
      const packageFlowBtn = shadow.getElementById('ih-jump-package-flow') as HTMLButtonElement;

      expect(monitorFlowBtn).not.toBeNull();
      expect(manageFlowBtn).not.toBeNull();
      expect(packageFlowBtn).not.toBeNull();

      monitorFlowBtn.click();
      expect(openSpy).toHaveBeenCalledWith(
        expect.stringContaining('/shell/monitoring/Messages/'),
        '_blank',
        'noopener,noreferrer'
      );
      expect(shadow.getElementById('ih-jump-popover')).toBeNull(); // Closed after click

      drawer.destroy();
    });

    it('renders navigation buttons inside Artifact Info panel', () => {
      const url =
        'https://my-tenant.integrationsuite.cfapps.eu10.hana.ondemand.com/shell/design/contentpackage/SalesPkg/integrationflows/OrderDispatch';
      (window as unknown as { location: unknown }).location = new URL(url);

      const drawer = new Drawer();
      drawer.mount();

      drawer.switchTab('info');
      const shadow = drawer.getShadowRoot()!;
      const content = shadow.getElementById('ih-drawer-content')!;

      expect(content.innerHTML).toContain('OrderDispatch');
      expect(content.innerHTML).toContain('SalesPkg');
      expect(content.innerHTML).toContain('Monitor Messages');
      expect(content.innerHTML).toContain('Manage Content');

      drawer.destroy();
    });
  });
});
