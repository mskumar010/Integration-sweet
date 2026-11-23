/**
 * Inline Trace Debugging Manager.
 * Highlights executed sequence flows with clickable envelope icons.
 * Envelope icons are positioned directly on sequence flow lines:
 * green for successful steps/flows and red for failed steps/flows.
 * Native SAP UI5 BPMN step shapes remain unblocked and interactable.
 * Deduplicates badges to guarantee exactly 1 badge per sequence flow.
 * Cleans up completely on deactivation.
 */

import { fetchMessageRunId, fetchRunSteps, type CpiTraceRunStep } from './messages';
import { calculateBadgePlacement, parseSvgPathPoints } from '../../common/geometry';
import { TraceModal } from '../ui/traceModal';
import { logger } from '../../common/logger';

function safeQuerySelector<T extends Element = Element>(root: ParentNode, selector: string): T | null {
  try {
    return root.querySelector<T>(selector);
  } catch {
    return null;
  }
}

function findElementByDataId<T extends Element = Element>(
  root: ParentNode,
  candidateSelector: string,
  targetId: string
): T | null {
  if (!targetId) return null;
  const baseId = targetId.includes('#') ? targetId.split('#')[0]! : null;

  // 1. Fast path: try standard querySelector if ID contains no quotes or backslashes
  if (!targetId.includes('"') && !targetId.includes('\\')) {
    const selectorParts = candidateSelector.split(',').map((s) => `${s.trim()}[data-element-id="${targetId}"]`);
    const direct = safeQuerySelector<T>(root, selectorParts.join(', '));
    if (direct) return direct;

    if (baseId && !baseId.includes('"') && !baseId.includes('\\')) {
      const baseParts = candidateSelector.split(',').map((s) => `${s.trim()}[data-element-id="${baseId}"]`);
      const baseDirect = safeQuerySelector<T>(root, baseParts.join(', '));
      if (baseDirect) return baseDirect;
    }
  }

  // 2. Safe robust fallback: iterate candidate elements by attribute value
  try {
    const candidates = root.querySelectorAll(candidateSelector);
    for (let i = 0; i < candidates.length; i++) {
      const el = candidates[i];
      const attr = el?.getAttribute('data-element-id');
      if (attr === targetId || (baseId && attr === baseId)) {
        return el as T;
      }
    }
  } catch {
    // Ignore any selector errors
  }

  return null;
}

export interface TraceBadgeClickCallback {
  (stepInfo: {
    sequenceFlowId: string;
    durationMs?: number;
    runId?: string;
    childCount?: number;
    isError?: boolean;
  }): void;
}

export class TraceBadgeManager {
  private static onBadgeClick: TraceBadgeClickCallback | null = null;
  private static activeMessageGuid: string | null = null;
  private static activeSteps: CpiTraceRunStep[] = [];
  private static activeRunId = '';
  private static activeUrlExtension = '';
  private static markedElements: (HTMLElement | SVGElement)[] = [];
  private static isScanning = false;

  public static isStepError(step?: CpiTraceRunStep | null): boolean {
    if (!step) return false;
    return (
      step.Error === true ||
      (typeof step.Error === 'string' && step.Error.toLowerCase() === 'true') ||
      (Boolean(step.Error) && step.Error !== 'false')
    );
  }

  public static init(onBadgeClick: TraceBadgeClickCallback, autoScan = false): void {
    this.onBadgeClick = onBadgeClick;
    if (autoScan) {
      this.scanAndInjectBadges();
    }
  }

  public static getActiveMessageGuid(): string | null {
    return this.activeMessageGuid;
  }

  /**
   * Activates inline trace debugging for a specific message run.
   */
  public static async showInlineTrace(
    messageGuid: string,
    _flowId = '',
    urlExtension = ''
  ): Promise<boolean> {
    if (!messageGuid) return false;

    // Clear any previous inline trace
    this.hideInlineTrace();
    this.activeMessageGuid = messageGuid;

    logger.info(`[TraceBadgeManager] Activating inline trace for message [${messageGuid}]...`);

    try {
      const runId = await fetchMessageRunId(messageGuid, urlExtension);
      if (this.activeMessageGuid !== messageGuid) return false;
      if (!runId) {
        logger.warn(`[TraceBadgeManager] No RunId found for message [${messageGuid}]`);
        this.activeMessageGuid = null;
        return false;
      }

      const steps = await fetchRunSteps(runId, urlExtension);
      if (this.activeMessageGuid !== messageGuid) return false;
      if (steps.length === 0) {
        logger.warn(`[TraceBadgeManager] No executed run steps found for run [${runId}]`);
        this.activeMessageGuid = null;
        return false;
      }

      logger.info(`[TraceBadgeManager] Found ${steps.length} executed run steps. Highlighting BPMN diagram...`);
      TraceBadgeManager.activeSteps = steps;
      TraceBadgeManager.activeRunId = runId;
      TraceBadgeManager.activeUrlExtension = urlExtension;
      this.markExecutedSteps(steps, runId);
      return true;
    } catch (err) {
      logger.error(`[TraceBadgeManager] Error activating inline trace for [${messageGuid}]:`, err);
      this.activeMessageGuid = null;
      return false;
    }
  }

  /**
   * Deactivates inline trace and clears all diagram markings.
   */
  public static hideInlineTrace(): void {
    this.activeMessageGuid = null;
    TraceBadgeManager.activeSteps = [];
    TraceBadgeManager.activeRunId = '';
    TraceBadgeManager.activeUrlExtension = '';
    TraceModal.hide();

    // 1. Remove highlight classes from marked elements
    this.markedElements.forEach((el) => {
      el.classList.remove(
        'ih-trace-active-step',
        'ih-trace-flow-active',
        'ih-trace-flow-error',
        'cpiHelper_inlineInfo',
        'cpiHelper_inlineInfo_error',
        'ih-step-error'
      );
      el.removeAttribute('data-ih-step-active');
      el.removeAttribute('ch_inline_active');
      el.removeAttribute('data-ih-badge-injected');
    });
    this.markedElements = [];

    // 2. Remove all injected badge groups and scrubber pills from the SVG canvas
    document.querySelectorAll('.ih-trace-badge, .ih-iteration-scrubber').forEach((el) => {
      el.parentNode?.removeChild(el);
    });

    // 3. Clear data-ih-badge-injected attribute from all edge containers
    document.querySelectorAll('[data-ih-badge-injected]').forEach((edge) => {
      edge.removeAttribute('data-ih-badge-injected');
    });

    // 4. Ensure no lingering trace highlight classes across the SVG canvas
    document.querySelectorAll(
      '.ih-trace-flow-active, .ih-trace-flow-error, .ih-trace-active-step, .ih-step-error'
    ).forEach((el) => {
      el.classList.remove(
        'ih-trace-flow-active',
        'ih-trace-flow-error',
        'ih-trace-active-step',
        'ih-step-error'
      );
    });

    logger.info('[TraceBadgeManager] Inline trace deactivated. Diagram cleared.');
  }

  /**
   * Marks executed steps on the BPMN diagram.
   * Native SAP UI5 BPMN step shapes remain unblocked and natively interactable (no onclick interception).
   * Trace inspection is performed via clickable envelope badges positioned on sequence flow lines.
   */
  private static markExecutedSteps(steps: CpiTraceRunStep[], runId: string): void {
    // Group steps by ModelStepId || StepId to identify multi-iteration loops / splitters
    const stepGroups = new Map<string, CpiTraceRunStep[]>();
    steps.forEach((step) => {
      const key = step.ModelStepId || step.StepId;
      if (!key) return;
      if (!stepGroups.has(key)) {
        stepGroups.set(key, []);
      }
      stepGroups.get(key)!.push(step);
    });

    stepGroups.forEach((groupSteps, stepKey) => {
      const firstStep = groupSteps[0];
      if (!firstStep) return;

      const candidateIds = [firstStep.ModelStepId, firstStep.StepId, stepKey].filter(
        (id): id is string => Boolean(id)
      );
      if (candidateIds.length === 0) return;

      const durationMs = this.calculateStepDuration(firstStep);
      const isError = this.isStepError(firstStep);

      // Check if this step is directly an edge or connection
      let edgeEl: SVGGElement | SVGPathElement | null = null;
      let matchedId = '';
      for (const id of candidateIds) {
        edgeEl = this.resolveEdgeElement(id);
        if (edgeEl) {
          matchedId = id;
          break;
        }
      }

      if (edgeEl) {
        const visualPath = this.getVisualPathFromEdge(edgeEl);
        if (visualPath) {
          const containerGroup =
            edgeEl.tagName.toLowerCase() === 'path' ? undefined : (edgeEl as SVGGElement);
          this.injectBadgeOnFlow(visualPath, containerGroup, {
            durationMs,
            runId,
            childCount: firstStep.ChildCount,
            isError,
            stepId: matchedId,
            iterations: groupSteps,
          });
        }
        return;
      }

      // If this step is a shape, highlight the shape without blocking clicks
      let shapeEl: HTMLElement | null = null;
      for (const id of candidateIds) {
        shapeEl = this.resolveShapeElement(id);
        if (shapeEl) {
          matchedId = id;
          break;
        }
      }

      if (shapeEl) {
        const target = this.getShapeVisualTarget(shapeEl);
        target.classList.add('ih-trace-active-step');
        target.setAttribute('data-ih-step-active', 'true');
        if (isError) {
          target.classList.add('ih-step-error');
        }
        // Step shape does NOT have onclick or pointer-events block, allowing native SAP UI5 interaction
        this.markedElements.push(target);

        // Find connected sequence flow line and attach envelope badge there
        const connectingFlow = this.findConnectingFlowForShape(shapeEl);
        if (connectingFlow) {
          this.injectBadgeOnFlow(connectingFlow.path, connectingFlow.container, {
            durationMs,
            runId,
            childCount: firstStep.ChildCount,
            isError,
            stepId: matchedId,
            iterations: groupSteps,
          });
        }
      }
    });
  }

  private static resolveEdgeElement(stepId: string): SVGGElement | SVGPathElement | null {
    const candidates = [
      `BPMNEdge_${stepId}`,
      stepId,
    ];
    if (stepId.includes('#')) {
      candidates.push(`BPMNEdge_${stepId.split('#')[0]}`);
      candidates.push(stepId.split('#')[0]!);
    }

    for (const id of candidates) {
      const el = document.getElementById(id);
      if (el && (el.tagName.toLowerCase() === 'path' || el.classList.contains('djs-connection') || el.id.startsWith('BPMNEdge_'))) {
        return el as unknown as (SVGGElement | SVGPathElement);
      }
    }

    const byDataId = findElementByDataId<SVGGElement | SVGPathElement>(
      document,
      'svg g.djs-connection, svg g[id^="BPMNEdge_"], svg path.sequenceFlow, svg path',
      stepId
    );
    if (byDataId) return byDataId;

    return null;
  }

  private static resolveShapeElement(stepId: string): HTMLElement | null {
    const candidates = [
      `BPMNShape_${stepId}`,
      stepId,
    ];
    if (stepId.includes('#')) {
      candidates.push(`BPMNShape_${stepId.split('#')[0]}`);
      candidates.push(stepId.split('#')[0]!);
    }

    for (const id of candidates) {
      const el = document.getElementById(id);
      if (el) return el as HTMLElement;
    }

    const byDataId = findElementByDataId<HTMLElement>(
      document,
      'g.djs-shape, g.djs-element, [data-element-id]',
      stepId
    );
    if (byDataId) return byDataId;

    return null;
  }

  private static getShapeVisualTarget(shapeEl: HTMLElement): HTMLElement {
    return (
      shapeEl.querySelector<HTMLElement>('g > rect') ||
      shapeEl.querySelector<HTMLElement>('g > circle') ||
      shapeEl.querySelector<HTMLElement>('g > path:not(.djs-outline)') ||
      shapeEl.querySelector<HTMLElement>('rect, circle, path') ||
      shapeEl
    );
  }

  private static getVisualPathFromEdge(edgeEl: SVGGElement | SVGPathElement): SVGPathElement | null {
    if (edgeEl.tagName.toLowerCase() === 'path') {
      return edgeEl as SVGPathElement;
    }
    return edgeEl.querySelector<SVGPathElement>(
      'g.djs-visual > path:not(.djs-outline), path.djs-visual:not(.djs-outline), path:not(.djs-outline):not(.ih-envelope-icon)'
    );
  }

  /**
   * Finds sequence flow path connected to the given shape by geometric proximity.
   */
  private static findConnectingFlowForShape(shapeEl: HTMLElement): { path: SVGPathElement; container?: SVGGElement } | null {
    let x = 0;
    let y = 0;
    let w = 0;
    let h = 0;

    const rect = shapeEl.querySelector('rect') || (shapeEl.tagName.toLowerCase() === 'rect' ? (shapeEl as unknown as SVGRectElement) : null);
    if (rect) {
      x = parseFloat(rect.getAttribute('x') || '0');
      y = parseFloat(rect.getAttribute('y') || '0');
      w = parseFloat(rect.getAttribute('width') || '0');
      h = parseFloat(rect.getAttribute('height') || '0');
    } else {
      const circle = shapeEl.querySelector('circle') || (shapeEl.tagName.toLowerCase() === 'circle' ? (shapeEl as unknown as SVGCircleElement) : null);
      if (circle) {
        const cx = parseFloat(circle.getAttribute('cx') || '0');
        const cy = parseFloat(circle.getAttribute('cy') || '0');
        const r = parseFloat(circle.getAttribute('r') || '0');
        x = cx - r;
        y = cy - r;
        w = r * 2;
        h = r * 2;
      } else {
        const polygon = shapeEl.querySelector('polygon') || (shapeEl.tagName.toLowerCase() === 'polygon' ? (shapeEl as unknown as SVGPolygonElement) : null);
        if (polygon) {
          const ptsAttr = polygon.getAttribute('points') || '';
          const pts = ptsAttr.trim().split(/[\s,]+/).map(Number).filter((n) => !Number.isNaN(n));
          if (pts.length >= 4) {
            let minX = Infinity;
            let maxX = -Infinity;
            let minY = Infinity;
            let maxY = -Infinity;
            for (let i = 0; i < pts.length; i += 2) {
              const px = pts[i]!;
              const py = pts[i + 1]!;
              if (px < minX) minX = px;
              if (px > maxX) maxX = px;
              if (py < minY) minY = py;
              if (py > maxY) maxY = py;
            }
            if (Number.isFinite(minX) && maxX > minX) {
              x = minX;
              y = minY;
              w = maxX - minX;
              h = maxY - minY;
            }
          }
        }
      }
    }

    // Check SVG transform on parent or shape (matrix or translate)
    const shapeContainer =
      shapeEl.closest<SVGElement>('g.djs-shape, g.djs-element, [data-element-id], g[id^="BPMNShape_"]') ||
      shapeEl;
    const transformCandidates = [
      shapeEl.getAttribute('transform'),
      shapeContainer !== shapeEl ? shapeContainer.getAttribute('transform') : null,
      shapeEl.parentElement && shapeEl.parentElement.tagName.toLowerCase() !== 'svg'
        ? shapeEl.parentElement.getAttribute('transform')
        : null,
    ];

    for (const tf of transformCandidates) {
      if (!tf) continue;
      let matched = false;
      // Match translate(tx [, ty])
      const translateRegex = /translate\(\s*([-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?)(?:[,\s]+([-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?))?\s*\)/gi;
      let tm: RegExpExecArray | null;
      while ((tm = translateRegex.exec(tf)) !== null) {
        if (tm[1]) {
          x += parseFloat(tm[1]) || 0;
          matched = true;
        }
        if (tm[2]) {
          y += parseFloat(tm[2]) || 0;
        }
      }
      // Match matrix(a b c d e f)
      const matrixRegex = /matrix\(\s*[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?[\s,]+[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?[\s,]+[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?[\s,]+[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?[\s,]+([-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?)[\s,]+([-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?)\s*\)/gi;
      let mm: RegExpExecArray | null;
      while ((mm = matrixRegex.exec(tf)) !== null) {
        if (mm[1]) {
          x += parseFloat(mm[1]) || 0;
          matched = true;
        }
        if (mm[2]) {
          y += parseFloat(mm[2]) || 0;
        }
      }
      if (matched) break;
    }

    if (w === 0 && h === 0) {
      try {
        const bbox = (shapeEl as unknown as SVGGraphicsElement).getBBox?.();
        if (bbox && (bbox.width > 0 || bbox.height > 0)) {
          x = bbox.x;
          y = bbox.y;
          w = bbox.width;
          h = bbox.height;
        }
      } catch {
        // Ignore bbox errors
      }
    }
    if (w === 0 && h === 0) {
      w = 100;
      h = 80;
    }

    const margin = 35;
    const allFlows = Array.from(
      document.querySelectorAll<SVGPathElement>(
        'g.djs-connection g.djs-visual > path:not(.djs-outline):not(.djs-hit):not(.ih-envelope-icon), ' +
        'g.djs-connection path.djs-visual:not(.djs-outline):not(.djs-hit):not(.ih-envelope-icon), ' +
        'g.djs-connection path:not(.djs-outline):not(.djs-hit):not(.ih-envelope-icon), ' +
        'g[id^="BPMNEdge_"] path:not(.djs-outline):not(.djs-hit):not(.ih-envelope-icon), ' +
        'path[id^="BPMNEdge_"]:not(.djs-outline):not(.djs-hit):not(.ih-envelope-icon), ' +
        'path.djs-connection:not(.djs-outline):not(.djs-hit):not(.ih-envelope-icon), ' +
        'path.sequenceFlow:not(.djs-outline):not(.djs-hit):not(.ih-envelope-icon), ' +
        'path[data-element-type="sequenceFlow"]:not(.djs-outline):not(.djs-hit):not(.ih-envelope-icon)'
      )
    );

    const candidateFlows: Array<{
      path: SVGPathElement;
      container?: SVGGElement;
      isStartNear: boolean;
      isEndNear: boolean;
      startDist: number;
      endDist: number;
    }> = [];

    for (const path of allFlows) {
      if (
        path.closest('defs') ||
        path.closest('symbol') ||
        path.closest('marker') ||
        path.closest('clipPath') ||
        path.closest('pattern') ||
        path.closest('mask') ||
        path.closest('.ih-trace-badge') ||
        path.closest('.djs-outline') ||
        path.closest('.djs-hit') ||
        path.classList.contains('djs-outline') ||
        path.classList.contains('djs-hit') ||
        this.isElementHidden(path)
      ) {
        continue;
      }
      const d = path.getAttribute('d');
      if (!d) continue;

      if (path.getAttribute('data-ih-badge-injected') === 'true') {
        continue;
      }

      const container = (path.closest<SVGGElement>('g.djs-connection, g[id^="BPMNEdge_"]') || path.parentElement) as SVGGElement | null;
      if (container && this.isDedicatedEdgeContainer(container)) {
        if (container.querySelector('.ih-trace-badge') || container.getAttribute('data-ih-badge-injected') === 'true') {
          continue;
        }
      }

      const points = parseSvgPathPoints(d);
      if (points.length < 2) continue;

      const startPt = points[0]!;
      const endPt = points[points.length - 1]!;

      const isStartNear = startPt.x >= x - margin && startPt.x <= x + w + margin && startPt.y >= y - margin && startPt.y <= y + h + margin;
      const isEndNear = endPt.x >= x - margin && endPt.x <= x + w + margin && endPt.y >= y - margin && endPt.y <= y + h + margin;

      if (isStartNear || isEndNear) {
        const startDist = Math.hypot(
          Math.max(0, x - startPt.x, startPt.x - (x + w)),
          Math.max(0, y - startPt.y, startPt.y - (y + h))
        );
        const endDist = Math.hypot(
          Math.max(0, x - endPt.x, endPt.x - (x + w)),
          Math.max(0, y - endPt.y, endPt.y - (y + h))
        );
        candidateFlows.push({
          path,
          container: container ?? undefined,
          isStartNear,
          isEndNear,
          startDist,
          endDist,
        });
      }
    }

    // Prefer closest outgoing flow (starts near this shape), fallback to closest incoming flow (ends near this shape)
    const outgoing = candidateFlows
      .filter((c) => c.isStartNear)
      .sort((a, b) => a.startDist - b.startDist)[0];
    if (outgoing) {
      return { path: outgoing.path, container: outgoing.container };
    }
    const incoming = candidateFlows
      .filter((c) => c.isEndNear)
      .sort((a, b) => a.endDist - b.endDist)[0];
    if (incoming) {
      return { path: incoming.path, container: incoming.container };
    }

    return null;
  }

  private static calculateStepDuration(step: CpiTraceRunStep): number {
    try {
      if (!step.StepStart || !step.StepStop) return 15;
      const parseTs = (raw: string): number => {
        const m = raw.match(/\/Date\((\d+)\)\//);
        if (m && m[1]) return parseInt(m[1], 10);
        const parsed = Date.parse(raw);
        if (Number.isFinite(parsed)) return parsed;
        const numOnly = raw.match(/\d+/);
        return numOnly ? parseInt(numOnly[0]!, 10) : NaN;
      };
      const start = parseTs(step.StepStart);
      const stop = parseTs(step.StepStop);
      if (Number.isFinite(start) && Number.isFinite(stop)) {
        const diff = stop - start;
        return Number.isFinite(diff) && diff >= 0 ? diff : 15;
      }
    } catch {
      // Ignore parsing errors
    }
    return 15;
  }

  private static isDedicatedEdgeContainer(el: Element | null): el is SVGGElement {
    if (!el || el.tagName.toLowerCase() === 'svg') return false;
    return (
      el.classList.contains('djs-connection') ||
      el.id.startsWith('BPMNEdge_') ||
      el.getAttribute('data-element-type') === 'sequenceFlow'
    );
  }

  private static isElementHidden(el: Element): boolean {
    if ((el as any).isConnected !== undefined && !(el as any).isConnected) {
      return true;
    }
    let curr: Element | null = el;
    while (curr && curr !== document.body && curr !== document.documentElement) {
      const tag = curr.tagName ? curr.tagName.toLowerCase() : '';
      if (
        tag === 'defs' ||
        tag === 'symbol' ||
        tag === 'template' ||
        tag === 'marker' ||
        tag === 'clippath' ||
        tag === 'pattern' ||
        tag === 'mask'
      ) {
        return true;
      }
      if (
        curr.getAttribute('display') === 'none' ||
        curr.getAttribute('visibility') === 'hidden' ||
        curr.getAttribute('visibility') === 'collapse' ||
        curr.getAttribute('opacity') === '0' ||
        curr.hasAttribute('hidden')
      ) {
        return true;
      }
      const styleAttr = curr.getAttribute('style') || '';
      if (
        /display\s*:\s*none/i.test(styleAttr) ||
        /visibility\s*:\s*(hidden|collapse)/i.test(styleAttr) ||
        /opacity\s*:\s*0(?:\.0+)?(?!\d)/i.test(styleAttr)
      ) {
        return true;
      }
      if ((curr as HTMLElement).style) {
        const s = (curr as HTMLElement).style;
        if (
          s.display === 'none' ||
          s.visibility === 'hidden' ||
          s.visibility === 'collapse' ||
          s.opacity === '0'
        ) {
          return true;
        }
      }
      curr = (curr.parentElement || (curr.parentNode as Element | null));
    }
    return false;
  }

  private static computePlacement(path: SVGPathElement): { point: { x: number; y: number }; normal: { x: number; y: number } } | null {
    if (
      path.closest('defs') ||
      path.closest('symbol') ||
      path.closest('marker') ||
      path.closest('clipPath') ||
      path.closest('pattern') ||
      path.closest('mask') ||
      path.closest('.ih-trace-badge') ||
      path.closest('.djs-outline') ||
      path.closest('.djs-hit') ||
      path.classList.contains('djs-outline') ||
      path.classList.contains('djs-hit') ||
      path.classList.contains('ih-envelope-icon') ||
      this.isElementHidden(path)
    ) {
      return null;
    }

    try {
      if (typeof path.getTotalLength === 'function') {
        const totalLen = path.getTotalLength();
        if (totalLen && totalLen >= 20 && Number.isFinite(totalLen)) {
          const midPoint = path.getPointAtLength(totalLen / 2);
          if (midPoint && (Math.abs(midPoint.x) >= 5 || Math.abs(midPoint.y) >= 5)) {
            const delta = Math.min(2, totalLen / 4);
            const p1 = path.getPointAtLength(Math.max(0, totalLen / 2 - delta));
            const p2 = path.getPointAtLength(Math.min(totalLen, totalLen / 2 + delta));
            const dx = p2.x - p1.x;
            const dy = p2.y - p1.y;
            const segLen = Math.hypot(dx, dy) || 1;
            const normal = { x: -dy / segLen, y: dx / segLen };

            return {
              point: { x: midPoint.x, y: midPoint.y },
              normal,
            };
          }
        }
      }
    } catch {
      // Fall through to geometry parser
    }

    const d = path.getAttribute('d');
    if (!d || !d.trim()) return null;

    const placement = calculateBadgePlacement(d, 30);
    if (!placement) return null;

    if (Math.abs(placement.point.x) < 5 && Math.abs(placement.point.y) < 5) {
      return null;
    }

    return {
      point: placement.point,
      normal: placement.normal,
    };
  }

  /**
   * Scans SVG sequence flows and injects envelope trace badges.
   * Guarantees strict deduplication: exactly 1 badge per sequence flow.
   */
  public static scanAndInjectBadges(): void {
    if (this.isScanning) return;
    this.isScanning = true;

    try {
      const edgeContainers = document.querySelectorAll<SVGGElement>(
        'svg g.djs-connection, svg g[id^="BPMNEdge_"]'
      );
      edgeContainers.forEach((edge) => {
        if (
          this.isElementHidden(edge) ||
          edge.querySelector('.ih-trace-badge') ||
          edge.getAttribute('data-ih-badge-injected') === 'true'
        ) {
          return;
        }
        const visualPath = edge.querySelector<SVGPathElement>(
          'g.djs-visual > path:not(.djs-outline):not(.ih-envelope-icon), path.djs-visual:not(.djs-outline):not(.ih-envelope-icon), path:not(.djs-outline):not(.ih-envelope-icon)'
        );
        if (visualPath) {
          this.injectBadgeOnFlow(visualPath, edge);
        }
      });

      const standaloneFlows = document.querySelectorAll<SVGPathElement>(
        'svg path.sequenceFlow:not(.djs-outline):not(.ih-envelope-icon), ' +
        'svg path[data-element-type="sequenceFlow"]:not(.djs-outline):not(.ih-envelope-icon), ' +
        'svg path[id^="BPMNEdge_"]:not(.djs-outline):not(.ih-envelope-icon), ' +
        'svg path.djs-connection:not(.djs-outline):not(.ih-envelope-icon)'
      );
      standaloneFlows.forEach((path) => {
        if (
          path.closest('.ih-trace-badge') ||
          path.closest('defs') ||
          path.closest('symbol') ||
          this.isElementHidden(path)
        ) {
          return;
        }
        if (path.getAttribute('data-ih-badge-injected') === 'true') return;
        const parent = path.closest<SVGGElement>('g.djs-connection, g[id^="BPMNEdge_"]') || (path.parentElement as SVGGElement | null);
        if (parent && this.isDedicatedEdgeContainer(parent)) {
          if (parent.querySelector('.ih-trace-badge') || parent.getAttribute('data-ih-badge-injected') === 'true') {
            return;
          }
        }
        this.injectBadgeOnFlow(path, parent && this.isDedicatedEdgeContainer(parent) ? parent : undefined);
      });
    } finally {
      this.isScanning = false;
    }
  }

  /**
   * Injects exactly one envelope badge directly onto a sequence flow SVG line.
   */
  public static injectBadgeOnFlow(
    path: SVGPathElement,
    container?: SVGGElement,
    stepOptions?: {
      durationMs?: number;
      runId?: string;
      childCount?: number;
      isError?: boolean;
      stepId?: string;
      iterations?: CpiTraceRunStep[];
    }
  ): void {
    if (
      path.closest('.ih-trace-badge') ||
      path.closest('defs') ||
      path.closest('symbol') ||
      path.closest('marker') ||
      path.closest('clipPath') ||
      path.closest('pattern') ||
      path.closest('mask') ||
      path.closest('.djs-outline') ||
      path.classList.contains('djs-outline') ||
      path.classList.contains('ih-envelope-icon') ||
      this.isElementHidden(path) ||
      (container && this.isElementHidden(container))
    ) {
      return;
    }

    const edgeGroup =
      (container && container.tagName.toLowerCase() !== 'path' ? container : null) ||
      path.closest<SVGGElement>('g.djs-connection, g[id^="BPMNEdge_"]') ||
      (path.parentElement && path.parentElement.tagName.toLowerCase() !== 'path'
        ? (path.parentElement as unknown as SVGGElement)
        : (path.ownerSVGElement as unknown as SVGGElement));
    if (!edgeGroup) return;

    // Strict deduplication checks
    if (path.getAttribute('data-ih-badge-injected') === 'true') return;
    if (this.isDedicatedEdgeContainer(edgeGroup)) {
      if (edgeGroup.querySelector('.ih-trace-badge')) return;
      if (edgeGroup.getAttribute('data-ih-badge-injected') === 'true') return;
    }

    const placement = this.computePlacement(path);
    if (!placement) return;

    const { point } = placement;
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y) || (Math.abs(point.x) < 5 && Math.abs(point.y) < 5)) {
      return;
    }

    // Position directly on the connecting sequence flow line
    const badgeX = Math.round(point.x * 10) / 10;
    const badgeY = Math.round(point.y * 10) / 10;

    const rawId =
      (edgeGroup && this.isDedicatedEdgeContainer(edgeGroup) && edgeGroup.getAttribute('data-element-id')) ||
      (edgeGroup && this.isDedicatedEdgeContainer(edgeGroup) && edgeGroup.id && !edgeGroup.id.startsWith('ih-') ? edgeGroup.id : null) ||
      path.getAttribute('data-element-id') ||
      (path.id && !path.id.startsWith('ih-') ? path.id : null) ||
      stepOptions?.stepId ||
      `flow_${Math.abs(Math.round(badgeX))}_${Math.abs(Math.round(badgeY))}`;

    const cleanId = rawId.replace(/^BPMNEdge_/, '');
    const badgeId = `ih-badge-${cleanId}`;

    if (document.getElementById(badgeId)) {
      return;
    }
    const existingBadges = document.querySelectorAll<SVGElement>('.ih-trace-badge');
    for (let i = 0; i < existingBadges.length; i++) {
      const b = existingBadges[i];
      if (
        b?.getAttribute('data-badge-for') === cleanId ||
        (stepOptions?.stepId && b?.getAttribute('data-step-id') === stepOptions.stepId)
      ) {
        return;
      }
    }

    let iterations = stepOptions?.iterations;
    if (!iterations && stepOptions?.childCount === undefined && (stepOptions?.stepId || cleanId)) {
      const targetId = stepOptions?.stepId || cleanId;
      const matched = TraceBadgeManager.activeSteps.filter(
        (s) => s.ModelStepId === targetId || s.StepId === targetId
      );
      if (matched.length > 1) {
        iterations = matched;
      }
    }
    const isMultiIteration = Boolean(iterations && iterations.length > 1);
    const totalIterations = iterations ? iterations.length : 1;
    let activeIterationIndex = 0;

    const isError = iterations ? this.isStepError(iterations[0]) : Boolean(stepOptions?.isError);
    const badgeGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    badgeGroup.id = badgeId;
    badgeGroup.setAttribute('class', `ih-trace-badge ${isError ? 'ih-trace-badge-error' : 'ih-trace-badge-success'}`);
    badgeGroup.setAttribute('data-edge-id', cleanId);
    badgeGroup.setAttribute('data-badge-for', cleanId);
    if (stepOptions?.stepId) {
      badgeGroup.setAttribute('data-step-id', stepOptions.stepId);
    }
    badgeGroup.setAttribute('transform', `translate(${badgeX}, ${badgeY})`);
    badgeGroup.setAttribute('style', 'cursor: pointer; pointer-events: auto;');

    // Background rect: green (#107e3e) for success, red (#d32f2f) for error
    const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    rect.setAttribute('x', '-14');
    rect.setAttribute('y', '-9');
    rect.setAttribute('width', '28');
    rect.setAttribute('height', '18');
    rect.setAttribute('rx', '5');
    rect.setAttribute('class', `ih-trace-badge-bg ${isError ? 'ih-trace-badge-bg-error' : 'ih-trace-badge-bg-success'}`);
    rect.setAttribute('fill', isError ? '#d32f2f' : '#107e3e');

    // Envelope Icon inside badge
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    icon.setAttribute('class', 'ih-envelope-icon');
    icon.setAttribute('d', 'M-7,-5 L7,-5 L7,5 L-7,5 Z M-6,-3.5 L0,1 L6,-3.5 M-6,4 L-1.5,0 M6,4 L1.5,0');
    icon.setAttribute('fill', 'none');
    icon.setAttribute('stroke', '#ffffff');
    icon.setAttribute('stroke-width', '1.2');

    badgeGroup.appendChild(rect);
    badgeGroup.appendChild(icon);

    // Multi-iteration canvas scrubber pill (R4)
    if (isMultiIteration && iterations) {
      const scrubber = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      scrubber.setAttribute('class', 'ih-iteration-scrubber');
      scrubber.setAttribute('transform', 'translate(18, -9)');
      scrubber.setAttribute('style', 'cursor: default; pointer-events: auto;');

      // Scrubber pill background
      const pillBg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      pillBg.setAttribute('class', 'ih-scrubber-pill-bg');
      pillBg.setAttribute('x', '0');
      pillBg.setAttribute('y', '0');
      pillBg.setAttribute('width', '88');
      pillBg.setAttribute('height', '18');
      pillBg.setAttribute('rx', '9');
      pillBg.setAttribute('fill', '#1e293b');
      pillBg.setAttribute('stroke', '#334155');
      pillBg.setAttribute('stroke-width', '1');
      scrubber.appendChild(pillBg);

      // Clickable Prev arrow
      const prevGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      prevGroup.setAttribute('class', 'ih-scrubber-prev');
      prevGroup.setAttribute('role', 'button');
      prevGroup.setAttribute('aria-label', 'Previous Iteration');
      prevGroup.setAttribute('style', 'cursor: default; opacity: 0.4;');

      const prevHit = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      prevHit.setAttribute('x', '0');
      prevHit.setAttribute('y', '0');
      prevHit.setAttribute('width', '18');
      prevHit.setAttribute('height', '18');
      prevHit.setAttribute('fill', 'transparent');

      const prevPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      prevPath.setAttribute('d', 'M 11 5 L 6 9 L 11 13');
      prevPath.setAttribute('stroke', '#94a3b8');
      prevPath.setAttribute('stroke-width', '1.5');
      prevPath.setAttribute('fill', 'none');
      prevPath.setAttribute('stroke-linecap', 'round');
      prevPath.setAttribute('stroke-linejoin', 'round');

      prevGroup.appendChild(prevHit);
      prevGroup.appendChild(prevPath);
      scrubber.appendChild(prevGroup);

      // Iteration text (Trace 1/N)
      const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      text.setAttribute('class', 'ih-scrubber-text');
      text.setAttribute('x', '44');
      text.setAttribute('y', '12.5');
      text.setAttribute('fill', '#f8fafc');
      text.setAttribute('font-size', '9');
      text.setAttribute('font-family', '-apple-system, BlinkMacSystemFont, sans-serif');
      text.setAttribute('font-weight', '600');
      text.setAttribute('text-anchor', 'middle');
      text.setAttribute('style', 'user-select: none; pointer-events: none;');
      text.textContent = `Trace 1/${totalIterations}`;
      scrubber.appendChild(text);

      // Clickable Next arrow
      const nextGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      nextGroup.setAttribute('class', 'ih-scrubber-next');
      nextGroup.setAttribute('role', 'button');
      nextGroup.setAttribute('aria-label', 'Next Iteration');
      nextGroup.setAttribute(
        'style',
        totalIterations > 1 ? 'cursor: pointer; opacity: 1;' : 'cursor: default; opacity: 0.4;'
      );

      const nextHit = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      nextHit.setAttribute('x', '70');
      nextHit.setAttribute('y', '0');
      nextHit.setAttribute('width', '18');
      nextHit.setAttribute('height', '18');
      nextHit.setAttribute('fill', 'transparent');

      const nextPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      nextPath.setAttribute('d', 'M 77 5 L 82 9 L 77 13');
      nextPath.setAttribute('stroke', '#94a3b8');
      nextPath.setAttribute('stroke-width', '1.5');
      nextPath.setAttribute('fill', 'none');
      nextPath.setAttribute('stroke-linecap', 'round');
      nextPath.setAttribute('stroke-linejoin', 'round');

      nextGroup.appendChild(nextHit);
      nextGroup.appendChild(nextPath);
      scrubber.appendChild(nextGroup);

      const updateIteration = (newIndex: number) => {
        if (newIndex < 0) newIndex = 0;
        if (newIndex >= totalIterations) newIndex = totalIterations - 1;
        activeIterationIndex = newIndex;

        text.textContent = `Trace ${activeIterationIndex + 1}/${totalIterations}`;

        if (activeIterationIndex === 0) {
          prevGroup.setAttribute('style', 'cursor: default; opacity: 0.4;');
        } else {
          prevGroup.setAttribute('style', 'cursor: pointer; opacity: 1;');
        }

        if (activeIterationIndex === totalIterations - 1) {
          nextGroup.setAttribute('style', 'cursor: default; opacity: 0.4;');
        } else {
          nextGroup.setAttribute('style', 'cursor: pointer; opacity: 1;');
        }

        const currentStep = iterations[activeIterationIndex]!;
        const stepHasError = this.isStepError(currentStep);

        badgeGroup.setAttribute(
          'class',
          `ih-trace-badge ${stepHasError ? 'ih-trace-badge-error' : 'ih-trace-badge-success'}`
        );
        rect.setAttribute(
          'class',
          `ih-trace-badge-bg ${stepHasError ? 'ih-trace-badge-bg-error' : 'ih-trace-badge-bg-success'}`
        );
        rect.setAttribute('fill', stepHasError ? '#d32f2f' : '#107e3e');

        if (stepHasError) {
          path.classList.add('ih-trace-flow-error');
        } else {
          path.classList.remove('ih-trace-flow-error');
        }
      };

      prevGroup.addEventListener('click', (e) => {
        e.stopPropagation();
        e.preventDefault();
        if (activeIterationIndex > 0) {
          updateIteration(activeIterationIndex - 1);
        }
      });

      nextGroup.addEventListener('click', (e) => {
        e.stopPropagation();
        e.preventDefault();
        if (activeIterationIndex < totalIterations - 1) {
          updateIteration(activeIterationIndex + 1);
        }
      });

      badgeGroup.appendChild(scrubber);
    }

    badgeGroup.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      logger.info(`[TraceBadgeManager] Clicked trace envelope badge [${cleanId}]`);

      const matchingStep = (iterations && iterations[activeIterationIndex]) ||
        TraceBadgeManager.activeSteps.find(
          (s) =>
            (stepOptions?.childCount !== undefined
              ? s.ChildCount === stepOptions.childCount
              : (stepOptions?.stepId && (s.ModelStepId === stepOptions.stepId || s.StepId === stepOptions.stepId)) ||
                (cleanId && (s.ModelStepId === cleanId || s.StepId === cleanId)))
        ) || {
          StepId: stepOptions?.stepId || cleanId,
          ModelStepId: stepOptions?.stepId || cleanId,
          ChildCount: stepOptions?.childCount ?? 1,
          RunId: stepOptions?.runId || TraceBadgeManager.activeRunId,
          Error: isError,
        };

      const currentStepIsError = this.isStepError(matchingStep);

      // Open Big Screen Floating Modal matching CPI Helper
      TraceModal.show({
        step: matchingStep,
        runId: stepOptions?.runId || TraceBadgeManager.activeRunId,
        allSteps: iterations && iterations.length > 0 ? iterations : (TraceBadgeManager.activeSteps.length > 0 ? TraceBadgeManager.activeSteps : [matchingStep]),
        urlExtension: TraceBadgeManager.activeUrlExtension,
      });

      if (this.onBadgeClick) {
        this.onBadgeClick({
          sequenceFlowId: stepOptions?.stepId || cleanId,
          durationMs: stepOptions?.durationMs ?? 15,
          runId: stepOptions?.runId,
          childCount: matchingStep.ChildCount,
          isError: currentStepIsError,
        });
      }
    });

    path.setAttribute('data-ih-badge-injected', 'true');
    if (this.isDedicatedEdgeContainer(edgeGroup)) {
      edgeGroup.setAttribute('data-ih-badge-injected', 'true');
    }
    path.classList.add('ih-trace-flow-active');
    if (isError) {
      path.classList.add('ih-trace-flow-error');
    }

    edgeGroup.appendChild(badgeGroup);
    this.markedElements.push(path);
  }

  public static destroy(): void {
    this.hideInlineTrace();
    this.onBadgeClick = null;
  }
}
