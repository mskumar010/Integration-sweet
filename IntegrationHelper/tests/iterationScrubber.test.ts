// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { TraceBadgeManager } from '../src/content/cpi/traceBadges';
import { TraceModal } from '../src/content/ui/traceModal';
import type { CpiTraceRunStep } from '../src/content/cpi/messages';

describe('Splitter Iteration Scrubber Pill on Canvas (R4)', () => {
  let svg: SVGSVGElement;
  let edge: SVGGElement;
  let flowPath: SVGPathElement;

  beforeEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();

    svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'cpi-bpmn-svg');
    svg.setAttribute('viewBox', '0 0 1000 1000');

    edge = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    edge.id = 'BPMNEdge_SplitStep';
    edge.setAttribute('class', 'djs-connection');

    flowPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    flowPath.setAttribute('d', 'M 100 200 L 300 200');
    flowPath.setAttribute('class', 'sequenceFlow');

    edge.appendChild(flowPath);
    svg.appendChild(edge);
    document.body.appendChild(svg);
  });

  afterEach(() => {
    TraceBadgeManager.hideInlineTrace();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('R4-T1: renders on-canvas SVG scrubber pill for multi-iteration loop steps (N > 1)', () => {
    const iterations: CpiTraceRunStep[] = [
      { StepId: 'SplitStep', ModelStepId: 'SplitStep', ChildCount: 1, Error: false },
      { StepId: 'SplitStep', ModelStepId: 'SplitStep', ChildCount: 2, Error: false },
      { StepId: 'SplitStep', ModelStepId: 'SplitStep', ChildCount: 3, Error: false },
    ];

    (TraceBadgeManager as any).activeSteps = iterations;
    (TraceBadgeManager as any).activeRunId = 'run-split-123';

    (TraceBadgeManager as any).markExecutedSteps(iterations, 'run-split-123');

    const scrubber = svg.querySelector('.ih-iteration-scrubber');
    expect(scrubber).not.toBeNull();

    const pillBg = scrubber?.querySelector('.ih-scrubber-pill-bg');
    expect(pillBg).not.toBeNull();

    const prevBtn = scrubber?.querySelector('.ih-scrubber-prev');
    expect(prevBtn).not.toBeNull();

    const nextBtn = scrubber?.querySelector('.ih-scrubber-next');
    expect(nextBtn).not.toBeNull();

    const text = scrubber?.querySelector('.ih-scrubber-text');
    expect(text?.textContent).toBe('Trace 1/3');
  });

  it('R4-T2: does NOT render scrubber pill for single-iteration steps (N = 1)', () => {
    const singleStep: CpiTraceRunStep[] = [
      { StepId: 'SingleStep', ModelStepId: 'SplitStep', ChildCount: 1, Error: false },
    ];

    (TraceBadgeManager as any).activeSteps = singleStep;
    (TraceBadgeManager as any).activeRunId = 'run-single-123';

    (TraceBadgeManager as any).markExecutedSteps(singleStep, 'run-single-123');

    const badge = svg.querySelector('.ih-trace-badge');
    expect(badge).not.toBeNull();

    const scrubber = svg.querySelector('.ih-iteration-scrubber');
    expect(scrubber).toBeNull();
  });

  it('R4-T3: clicking Next arrow navigates to next iteration and updates scrubber label', () => {
    const iterations: CpiTraceRunStep[] = [
      { StepId: 'SplitStep', ModelStepId: 'SplitStep', ChildCount: 1, Error: false },
      { StepId: 'SplitStep', ModelStepId: 'SplitStep', ChildCount: 2, Error: false },
      { StepId: 'SplitStep', ModelStepId: 'SplitStep', ChildCount: 3, Error: false },
    ];

    (TraceBadgeManager as any).activeSteps = iterations;
    (TraceBadgeManager as any).markExecutedSteps(iterations, 'run-split-123');

    const scrubber = svg.querySelector('.ih-iteration-scrubber')!;
    const nextBtn = scrubber.querySelector('.ih-scrubber-next')!;
    const text = scrubber.querySelector('.ih-scrubber-text')!;

    expect(text.textContent).toBe('Trace 1/3');

    // Click Next
    nextBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(text.textContent).toBe('Trace 2/3');

    // Click Next again
    nextBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(text.textContent).toBe('Trace 3/3');
  });

  it('R4-T4: clicking Prev arrow navigates back to previous iteration and updates scrubber label', () => {
    const iterations: CpiTraceRunStep[] = [
      { StepId: 'SplitStep', ModelStepId: 'SplitStep', ChildCount: 1, Error: false },
      { StepId: 'SplitStep', ModelStepId: 'SplitStep', ChildCount: 2, Error: false },
      { StepId: 'SplitStep', ModelStepId: 'SplitStep', ChildCount: 3, Error: false },
    ];

    (TraceBadgeManager as any).activeSteps = iterations;
    (TraceBadgeManager as any).markExecutedSteps(iterations, 'run-split-123');

    const scrubber = svg.querySelector('.ih-iteration-scrubber')!;
    const nextBtn = scrubber.querySelector('.ih-scrubber-next')!;
    const prevBtn = scrubber.querySelector('.ih-scrubber-prev')!;
    const text = scrubber.querySelector('.ih-scrubber-text')!;

    // Move to 2/3
    nextBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(text.textContent).toBe('Trace 2/3');

    // Click Prev back to 1/3
    prevBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(text.textContent).toBe('Trace 1/3');
  });

  it('R4-T5: boundary limits clamp index cleanly (cannot go below 1 or exceed N)', () => {
    const iterations: CpiTraceRunStep[] = [
      { StepId: 'SplitStep', ModelStepId: 'SplitStep', ChildCount: 1, Error: false },
      { StepId: 'SplitStep', ModelStepId: 'SplitStep', ChildCount: 2, Error: false },
    ];

    (TraceBadgeManager as any).activeSteps = iterations;
    (TraceBadgeManager as any).markExecutedSteps(iterations, 'run-split-123');

    const scrubber = svg.querySelector('.ih-iteration-scrubber')!;
    const nextBtn = scrubber.querySelector('.ih-scrubber-next')!;
    const prevBtn = scrubber.querySelector('.ih-scrubber-prev')!;
    const text = scrubber.querySelector('.ih-scrubber-text')!;

    // At 1/2, clicking Prev should not drop below 1/2
    prevBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(text.textContent).toBe('Trace 1/2');

    // Move to 2/2
    nextBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(text.textContent).toBe('Trace 2/2');

    // At 2/2, clicking Next should not exceed 2/2
    nextBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(text.textContent).toBe('Trace 2/2');
  });

  it('R4-T6: active iteration is passed to TraceModal.show and onBadgeClick when badge is clicked', async () => {
    const iterations: CpiTraceRunStep[] = [
      { StepId: 'SplitStep', ModelStepId: 'SplitStep', ChildCount: 1, Error: false },
      { StepId: 'SplitStep', ModelStepId: 'SplitStep', ChildCount: 2, Error: false },
      { StepId: 'SplitStep', ModelStepId: 'SplitStep', ChildCount: 3, Error: false },
    ];

    let callbackStepInfo: any = null;
    TraceBadgeManager.init((info) => {
      callbackStepInfo = info;
    });

    (TraceBadgeManager as any).activeSteps = iterations;
    (TraceBadgeManager as any).activeRunId = 'run-split-123';
    (TraceBadgeManager as any).markExecutedSteps(iterations, 'run-split-123');

    const scrubber = svg.querySelector('.ih-iteration-scrubber')!;
    const nextBtn = scrubber.querySelector('.ih-scrubber-next')!;
    const badge = svg.querySelector('.ih-trace-badge')!;

    // Advance to iteration 2
    nextBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    const showSpy = vi.spyOn(TraceModal, 'show').mockImplementation(() => Promise.resolve());

    // Click badge envelope
    badge.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 25));

    expect(showSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        step: expect.objectContaining({ ChildCount: 2, ModelStepId: 'SplitStep' }),
      })
    );

    expect(callbackStepInfo).not.toBeNull();
    expect(callbackStepInfo.childCount).toBe(2);

    showSpy.mockRestore();
  });

  it('R4-T7: updates badge color and styling dynamically based on the active iteration error status', () => {
    const iterations: CpiTraceRunStep[] = [
      { StepId: 'SplitStep', ModelStepId: 'SplitStep', ChildCount: 1, Error: false }, // Success
      { StepId: 'SplitStep', ModelStepId: 'SplitStep', ChildCount: 2, Error: true }, // Failure
    ];

    (TraceBadgeManager as any).activeSteps = iterations;
    (TraceBadgeManager as any).markExecutedSteps(iterations, 'run-split-123');

    const badge = svg.querySelector('.ih-trace-badge')!;
    const rect = badge.querySelector('.ih-trace-badge-bg')!;
    const scrubber = svg.querySelector('.ih-iteration-scrubber')!;
    const nextBtn = scrubber.querySelector('.ih-scrubber-next')!;
    const prevBtn = scrubber.querySelector('.ih-scrubber-prev')!;

    // Iteration 1 is success
    expect(rect.getAttribute('fill')).toBe('#107e3e');
    expect(badge.classList.contains('ih-trace-badge-success')).toBe(true);
    expect(flowPath.classList.contains('ih-trace-flow-error')).toBe(false);

    // Advance to Iteration 2 (Error: true)
    nextBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    expect(rect.getAttribute('fill')).toBe('#d32f2f');
    expect(badge.classList.contains('ih-trace-badge-error')).toBe(true);
    expect(flowPath.classList.contains('ih-trace-flow-error')).toBe(true);

    // Retreat to Iteration 1 (Error: false)
    prevBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    expect(rect.getAttribute('fill')).toBe('#107e3e');
    expect(badge.classList.contains('ih-trace-badge-success')).toBe(true);
    expect(flowPath.classList.contains('ih-trace-flow-error')).toBe(false);
  });

  it('R4-T8: cleans up all .ih-iteration-scrubber elements when hideInlineTrace() is called', () => {
    const iterations: CpiTraceRunStep[] = [
      { StepId: 'SplitStep', ModelStepId: 'SplitStep', ChildCount: 1, Error: false },
      { StepId: 'SplitStep', ModelStepId: 'SplitStep', ChildCount: 2, Error: false },
    ];

    (TraceBadgeManager as any).activeSteps = iterations;
    (TraceBadgeManager as any).markExecutedSteps(iterations, 'run-split-123');

    expect(svg.querySelectorAll('.ih-iteration-scrubber').length).toBe(1);

    TraceBadgeManager.hideInlineTrace();

    expect(svg.querySelectorAll('.ih-iteration-scrubber').length).toBe(0);
    expect(svg.querySelectorAll('.ih-trace-badge').length).toBe(0);
  });
});
