/**
 * Shadow DOM Floating Wire Inspector Modal for Inline Trace Details.
 * Implements full CPI-Helper step inspection:
 * - Properties, Headers, Body (lossless formatter Pretty/Raw + Copy/Download/Archive/Search)
 * - Response (adapter call status, URL, response body, headers)
 * - Changes (before/after line diff vs next executed step in branch)
 * - Log (RunStepProperties), Info, Error
 * - Run Picker for multi-iteration splitter/loop steps (>1 / >20 runs)
 * - AbortController cancellation on rapid tab/step switches
 */

import { CpiApiClient, encodeODataKey, parseODataTimestampMs } from '../cpi/api';
import {
  buildODataBase,
  checkMessageTraceAvailability,
  fetchAttachmentBody,
  fetchRunStepProperties,
  fetchStepTraceBundle,
  type CpiKeyValueItem,
  type CpiQueryContext,
  type CpiRunStepTrace,
  type CpiTraceRunStep,
} from '../cpi/messages';
import { prettifyPayload } from '../../common/formatter';
import { computeLineDiff } from '../../common/textDiff';
import { clearAndAppend, createSvgIcon, downloadTextFile, el } from './dom';
import { attachShadowStylesheet } from './shadowStyles';

export interface TraceModalOptions {
  step: CpiTraceRunStep;
  runId: string;
  allSteps: CpiTraceRunStep[];
  rawSteps?: CpiTraceRunStep[];
  stepIterations?: CpiTraceRunStep[];
  messageGuid?: string;
  urlExtension?: string;
  runtimePathExtension?: string;
  theme?: 'light' | 'dark';
}

type ModalTabId = 'properties' | 'headers' | 'body' | 'response' | 'changes' | 'log' | 'info' | 'error';

export function findCallStep(
  element: CpiTraceRunStep,
  allSteps: CpiTraceRunStep[]
): CpiTraceRunStep | null {
  if (element.StepId === element.ModelStepId) return element;
  if (!element.ModelStepId || !String(element.StepId || '').startsWith(`${element.ModelStepId}#`)) {
    return null;
  }
  const childCount = element.ChildCount ?? 0;
  return (
    allSteps
      .filter(
        (run) =>
          run.RunId === element.RunId &&
          run.StepId === element.ModelStepId &&
          (run.ChildCount ?? 0) < childCount
      )
      .sort((a, b) => (b.ChildCount ?? 0) - (a.ChildCount ?? 0))[0] ?? null
  );
}

export function findCallSubSteps(
  element: CpiTraceRunStep,
  allSteps: CpiTraceRunStep[]
): CpiTraceRunStep[] {
  const callStep = findCallStep(element, allSteps);
  if (!callStep) return [];
  const callCount = callStep.ChildCount ?? 0;
  const stopMs = parseODataTimestampMs(callStep.StepStop);
  return allSteps
    .filter((run) => {
      if (run.RunId !== callStep.RunId) return false;
      if ((run.ChildCount ?? 0) <= callCount) return false;
      if (!String(run.StepId || '').startsWith(`${callStep.ModelStepId}#`)) return false;
      const startMs = parseODataTimestampMs(run.StepStart);
      if (stopMs !== null && startMs !== null && startMs > stopMs) return false;
      return true;
    })
    .sort((a, b) => (a.ChildCount ?? 0) - (b.ChildCount ?? 0));
}

export function findNextExecutedSteps(
  element: CpiTraceRunStep,
  executedSteps: CpiTraceRunStep[]
): CpiTraceRunStep[] {
  const currentChild = element.ChildCount ?? 0;
  const later = executedSteps
    .filter((r) => r.RunId === element.RunId && (r.ChildCount ?? 0) > currentChild)
    .sort((a, b) => (a.ChildCount ?? 0) - (b.ChildCount ?? 0));
  return [
    ...later.filter((r) => r.BranchId === element.BranchId),
    ...later.filter((r) => r.BranchId !== element.BranchId),
  ];
}

function parseHeaderLines(text: string): CpiKeyValueItem[] {
  return String(text ?? '')
    .split('\n')
    .map((line) => line.match(/^\s*([^:]+?)\s*:\s?(.*)$/))
    .filter((m): m is RegExpMatchArray => Boolean(m))
    .map((m) => ({ Name: m[1]!, Value: m[2]! }));
}

function isTruthyError(err: unknown): boolean {
  return (
    err === true ||
    (typeof err === 'string' && err.toLowerCase() !== 'false' && err.trim() !== '') ||
    (Boolean(err) && err !== 'false')
  );
}

export class TraceModal {
  private static hostEl: HTMLElement | null = null;
  private static keydownListener: ((e: KeyboardEvent) => void) | null = null;
  private static activeStep: CpiTraceRunStep | null = null;
  private static activeRunId = '';
  private static allSteps: CpiTraceRunStep[] = [];
  private static rawSteps: CpiTraceRunStep[] = [];
  private static stepIterations: CpiTraceRunStep[] = [];
  private static messageGuid = '';
  private static urlExtension = '';
  private static runtimePathExtension = '';
  private static activeTab: ModalTabId = 'properties';
  private static loadRequestId = 0;
  private static activeAbort: AbortController | null = null;
  private static isFullscreen = false;

  public static async show(options: TraceModalOptions): Promise<void> {
    this.activeStep = options.step;
    this.activeRunId = options.runId || options.step.RunId || '';
    this.allSteps = options.allSteps?.length ? options.allSteps : [options.step];
    this.rawSteps = options.rawSteps?.length ? options.rawSteps : this.allSteps;
    this.messageGuid = options.messageGuid || '';
    this.urlExtension = options.urlExtension || '';
    this.runtimePathExtension = options.runtimePathExtension || '';

    if (options.stepIterations?.length) {
      this.stepIterations = options.stepIterations;
    } else {
      const targetId = options.step.ModelStepId || options.step.StepId;
      const matching = this.allSteps.filter(
        (s) => (s.ModelStepId && s.ModelStepId === targetId) || (s.StepId && s.StepId === targetId)
      );
      this.stepIterations = matching.length > 1 ? matching : [options.step];
    }

    this.mount(options.theme);
    await this.renderContent();
  }

  public static hide(): void {
    this.activeAbort?.abort();
    this.activeAbort = null;
    if (this.keydownListener) {
      window.removeEventListener('keydown', this.keydownListener);
      this.keydownListener = null;
    }
    if (this.hostEl) {
      this.hostEl.remove();
      this.hostEl = null;
    }
  }

  private static detectTheme(): 'light' | 'dark' {
    if (typeof document === 'undefined') return 'light';
    const drawerHost = document.getElementById('ih-drawer-host');
    if (drawerHost?.getAttribute('data-theme') === 'dark') return 'dark';
    if (document.documentElement.classList.contains('sapUiTheme-sap_horizon_dark')) return 'dark';
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  private static mount(theme?: 'light' | 'dark'): void {
    this.hide();

    const host = document.createElement('div');
    host.id = 'ih-trace-modal-root';
    host.setAttribute('data-theme', theme ?? this.detectTheme());
    const shadow = host.attachShadow({ mode: 'open' });
    attachShadowStylesheet(shadow, 'traceModal.css');

    const backdrop = el('div', { className: 'ih-modal-backdrop' });
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) this.hide();
    });

    const dialog = el('div', {
      className: `ih-modal-dialog${this.isFullscreen ? ' ih-modal-fullscreen' : ''}`,
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': 'Integration Sweet Trace Inspector',
    });
    backdrop.appendChild(dialog);
    shadow.appendChild(backdrop);

    document.body.appendChild(host);
    this.hostEl = host;

    this.keydownListener = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        this.hide();
      }
    };
    window.addEventListener('keydown', this.keydownListener);
  }

  private static findStepIndex(step: CpiTraceRunStep): number {
    return this.allSteps.findIndex((s) => {
      if (step.ChildCount !== undefined && s.ChildCount !== undefined) {
        const sameRun = !step.RunId || !s.RunId || step.RunId === s.RunId;
        if (sameRun && s.ChildCount === step.ChildCount) return true;
      }
      return (
        (Boolean(s.ModelStepId) && s.ModelStepId === step.ModelStepId) ||
        (Boolean(s.StepId) && s.StepId === step.StepId)
      );
    });
  }

  private static async renderContent(): Promise<void> {
    if (!this.hostEl?.shadowRoot || !this.activeStep) return;
    const dialog = this.hostEl.shadowRoot.querySelector('.ih-modal-dialog');
    if (!dialog) return;

    const step = this.activeStep;
    const hasError = isTruthyError(step.Error);
    if (this.activeTab === 'error' && !hasError) {
      this.activeTab = 'properties';
    }

    const stepName = step.ModelStepId || step.StepId || 'Step';
    const currentIndex = this.findStepIndex(step);
    const hasPrev = currentIndex > 0;
    const hasNext = currentIndex >= 0 && currentIndex < this.allSteps.length - 1;
    const hasResponse = findCallSubSteps(step, this.rawSteps).length > 0;
    if (this.activeTab === 'response' && !hasResponse) {
      this.activeTab = 'properties';
    }

    // Header
    const closeBtn = el('button', {
      className: 'ih-modal-close-btn',
      id: 'ih-modal-btn-close',
      title: 'Close Modal',
      type: 'button',
    });
    closeBtn.appendChild(createSvgIcon('close', 18));
    closeBtn.addEventListener('click', () => this.hide());

    const fsBtn = el('button', {
      className: 'ih-modal-close-btn',
      id: 'ih-modal-btn-fullscreen',
      title: this.isFullscreen ? 'Exit Fullscreen' : 'Fullscreen',
      type: 'button',
    });
    fsBtn.appendChild(createSvgIcon(this.isFullscreen ? 'collapse' : 'expand', 16));
    fsBtn.addEventListener('click', () => {
      this.isFullscreen = !this.isFullscreen;
      dialog.classList.toggle('ih-modal-fullscreen', this.isFullscreen);
      clearAndAppend(fsBtn, createSvgIcon(this.isFullscreen ? 'collapse' : 'expand', 16));
    });

    const header = el(
      'div',
      { className: 'ih-modal-header' },
      el(
        'div',
        { className: 'ih-modal-title-area' },
        el('span', { className: 'ih-modal-title', textContent: 'Integration Sweet - Content Before Step' }),
        el('span', { className: 'ih-modal-step-badge', textContent: stepName })
      ),
      el('div', { className: 'ih-modal-header-actions' }, fsBtn, closeBtn)
    );

    // Optional Run Picker when step ran multiple times (splitter / loop)
    let runPickerEl: HTMLElement | null = null;
    if (this.stepIterations.length > 1) {
      const activeIterIdx = Math.max(
        0,
        this.stepIterations.findIndex(
          (iter) =>
            iter === step ||
            (iter.ChildCount !== undefined && iter.ChildCount === step.ChildCount)
        )
      );
      const select = el('select', {
        className: 'ih-run-picker-select',
        'aria-label': 'Execution run of this step',
      }) as HTMLSelectElement;

      this.stepIterations.forEach((iter, idx) => {
        const opt = document.createElement('option');
        opt.value = String(idx);
        const branchTxt = iter.BranchId != null ? ` · branch ${iter.BranchId}` : '';
        const errTxt = isTruthyError(iter.Error) ? ' · error' : '';
        opt.textContent = `Run ${idx + 1} (Child ${iter.ChildCount ?? '?'})${branchTxt}${errTxt}`;
        if (idx === activeIterIdx) opt.selected = true;
        select.appendChild(opt);
      });

      const prevRunBtn = el(
        'button',
        { className: 'ih-modal-btn', type: 'button', disabled: activeIterIdx <= 0 },
        createSvgIcon('chevronLeft', 13)
      );
      const nextRunBtn = el(
        'button',
        {
          className: 'ih-modal-btn',
          type: 'button',
          disabled: activeIterIdx >= this.stepIterations.length - 1,
        },
        createSvgIcon('chevronRight', 13)
      );

      const selectRunAt = (idx: number) => {
        const nextIter = this.stepIterations[idx];
        if (!nextIter) return;
        this.activeStep = nextIter;
        this.activeRunId = nextIter.RunId || this.activeRunId;
        void this.renderContent();
      };

      select.addEventListener('change', () => selectRunAt(Number(select.value)));
      prevRunBtn.addEventListener('click', () => selectRunAt(activeIterIdx - 1));
      nextRunBtn.addEventListener('click', () => selectRunAt(activeIterIdx + 1));

      const errCount = this.stepIterations.filter((r) => isTruthyError(r.Error)).length;
      const countText = `${this.stepIterations.length} runs of this step${
        errCount ? `, ${errCount} with error` : ''
      }`;
      runPickerEl = el(
        'div',
        { className: 'ih-run-picker-bar' },
        prevRunBtn,
        select,
        nextRunBtn,
        el('span', { className: 'ih-run-picker-count', textContent: countText })
      );
    }

    // Tabs Bar
    const tabDefs: Array<{ id: ModalTabId; label: string; isError?: boolean }> = [
      { id: 'properties', label: 'Properties' },
      { id: 'headers', label: 'Headers' },
      { id: 'body', label: 'Body' },
      ...(hasResponse ? [{ id: 'response' as ModalTabId, label: 'Response' }] : []),
      { id: 'changes', label: 'Changes' },
      { id: 'log', label: 'Log' },
      { id: 'info', label: 'Info' },
      ...(hasError ? [{ id: 'error' as ModalTabId, label: 'Error', isError: true }] : []),
    ];

    const tabsBar = el('div', { className: 'ih-modal-tabs-bar' });
    for (const tab of tabDefs) {
      const btn = el('button', {
        type: 'button',
        className: `ih-modal-tab-btn${this.activeTab === tab.id ? ' ih-active' : ''}${
          tab.isError ? ' ih-tab-error' : ''
        }`,
        'data-tab': tab.id,
        textContent: tab.label,
      });
      btn.addEventListener('click', () => {
        this.activeTab = tab.id;
        void this.renderContent();
      });
      tabsBar.appendChild(btn);
    }

    // Loading Body
    const bodyEl = el(
      'div',
      { className: 'ih-modal-body', id: 'ih-modal-tab-content' },
      el(
        'div',
        { className: 'ih-modal-empty' },
        createSvgIcon('refresh', 22, 2, 'ih-spin'),
        el('div', { textContent: 'Loading trace data...' })
      )
    );

    // Footer
    const prevBtn = el(
      'button',
      { className: 'ih-modal-btn', id: 'ih-modal-btn-prev', type: 'button', disabled: !hasPrev },
      createSvgIcon('chevronLeft', 14),
      'Prev Step'
    );
    prevBtn.addEventListener('click', () => {
      if (hasPrev && this.allSteps[currentIndex - 1]) {
        this.activeStep = this.allSteps[currentIndex - 1]!;
        this.activeRunId = this.activeStep.RunId || this.activeRunId;
        void this.renderContent();
      }
    });

    const nextBtn = el(
      'button',
      { className: 'ih-modal-btn', id: 'ih-modal-btn-next', type: 'button', disabled: !hasNext },
      'Next Step',
      createSvgIcon('chevronRight', 14)
    );
    nextBtn.addEventListener('click', () => {
      if (hasNext && this.allSteps[currentIndex + 1]) {
        this.activeStep = this.allSteps[currentIndex + 1]!;
        this.activeRunId = this.activeStep.RunId || this.activeRunId;
        void this.renderContent();
      }
    });

    const closeFooterBtn = el('button', {
      className: 'ih-modal-btn ih-modal-btn-primary',
      id: 'ih-modal-btn-close-footer',
      type: 'button',
      textContent: 'Close',
    });
    closeFooterBtn.addEventListener('click', () => this.hide());

    const footer = el(
      'div',
      { className: 'ih-modal-footer' },
      el('div', { className: 'ih-modal-nav-group' }, prevBtn, nextBtn),
      closeFooterBtn
    );

    clearAndAppend(dialog, header, runPickerEl, tabsBar, bodyEl, footer);

    await this.loadActiveTabData();
  }

  private static async loadActiveTabData(): Promise<void> {
    if (!this.hostEl?.shadowRoot || !this.activeStep) return;
    const contentEl = this.hostEl.shadowRoot.querySelector<HTMLElement>('#ih-modal-tab-content');
    if (!contentEl) return;

    this.activeAbort?.abort();
    const abort = new AbortController();
    this.activeAbort = abort;

    const requestId = ++this.loadRequestId;
    const currentTab = this.activeTab;
    const step = this.activeStep;
    const runId = step.RunId || this.activeRunId;
    const childCount = step.ChildCount ?? 0;

    const ctx: CpiQueryContext = {
      urlExtension: this.urlExtension,
      runtimePathExtension: this.runtimePathExtension,
      signal: abort.signal,
    };

    const isStale = (): boolean =>
      abort.signal.aborted ||
      this.loadRequestId !== requestId ||
      this.activeTab !== currentTab ||
      this.activeStep !== step;

    try {
      if (currentTab === 'info') {
        clearAndAppend(contentEl, this.buildInfoTable(step, runId));
        return;
      }

      if (currentTab === 'error') {
        const errorText =
          typeof step.Error === 'string'
            ? step.Error
            : step.Error
              ? 'Error occurred during step execution.'
              : 'No error details recorded.';
        clearAndAppend(contentEl, el('div', { className: 'ih-modal-error-box', textContent: errorText }));
        return;
      }

      if (currentTab === 'log') {
        const items = await fetchRunStepProperties(runId, childCount, ctx).catch(() => []);
        if (isStale()) return;
        clearAndAppend(contentEl, this.buildKeyValueTable(items));
        return;
      }

      if (currentTab === 'response') {
        const node = await this.buildResponseTab(step, ctx, isStale);
        if (isStale()) return;
        clearAndAppend(contentEl, node);
        return;
      }

      if (currentTab === 'changes') {
        const node = await this.buildChangesTab(step, runId, childCount, ctx, isStale);
        if (isStale()) return;
        clearAndAppend(contentEl, node);
        return;
      }

      // Properties / Headers / Body share TraceMessages lookup
      const base = buildODataBase(ctx);
      const traceMsgUrl = `${base}/MessageProcessingLogRunSteps(RunId='${encodeODataKey(
        runId
      )}',ChildCount=${childCount})/TraceMessages?$format=json`;
      const traceResp = await CpiApiClient.fetch<{ d: { results: Array<{ TraceId: string }> } }>(
        traceMsgUrl,
        { urlExtension: this.urlExtension, signal: abort.signal }
      ).catch(() => null);

      if (isStale()) return;

      const sortedTraces = [...(traceResp?.d?.results || [])].sort(
        (a, b) => Number(a.TraceId) - Number(b.TraceId)
      );
      const traceId = sortedTraces[0]?.TraceId;

      if (!traceId) {
        let msg =
          'No trace payload or headers found for step (trace may have expired or was not recorded in TRACE mode).';
        if (this.messageGuid) {
          const avail = await checkMessageTraceAvailability(this.messageGuid, ctx).catch(() => null);
          if (isStale()) return;
          if (avail?.reason === 'EXPIRED') {
            msg = 'Trace data has expired (SAP CPI retains trace payloads for ~1 hour).';
          } else if (avail?.reason === 'NOT_TRACE') {
            msg = `Trace is not enabled for this message (LogLevel: ${avail.logLevel || 'INFO'}).`;
          }
        }
        clearAndAppend(contentEl, el('div', { className: 'ih-modal-empty', textContent: msg }));
        return;
      }

      if (currentTab === 'properties') {
        const propsUrl = `${base}/TraceMessages(${traceId})/ExchangeProperties?$format=json`;
        const resp = await CpiApiClient.fetch<{ d: { results: CpiKeyValueItem[] } }>(propsUrl, {
          urlExtension: this.urlExtension,
          signal: abort.signal,
        });
        if (isStale()) return;
        clearAndAppend(contentEl, this.buildKeyValueTable(resp?.d?.results || []));
      } else if (currentTab === 'headers') {
        const headersUrl = `${base}/TraceMessages(${traceId})/Properties?$format=json`;
        const resp = await CpiApiClient.fetch<{ d: { results: CpiKeyValueItem[] } }>(headersUrl, {
          urlExtension: this.urlExtension,
          signal: abort.signal,
        });
        if (isStale()) return;
        clearAndAppend(contentEl, this.buildKeyValueTable(resp?.d?.results || []));
      } else if (currentTab === 'body') {
        const bodyUrl = `${base}/TraceMessages(${traceId})/$value`;
        const bodyText = await CpiApiClient.fetch<string>(bodyUrl, {
          headers: { Accept: '*/*' },
          urlExtension: this.urlExtension,
          signal: abort.signal,
        });
        if (isStale()) return;
        clearAndAppend(
          contentEl,
          this.buildPayloadViewer(
            typeof bodyText === 'string' ? bodyText : String(bodyText ?? ''),
            traceId,
            `${step.ModelStepId || step.StepId}_${runId}_${childCount}`
          )
        );
      }
    } catch (err) {
      if (isStale() || (err instanceof DOMException && err.name === 'AbortError')) return;
      clearAndAppend(
        contentEl,
        el('div', {
          className: 'ih-modal-error-box',
          textContent: `Failed to load step details: ${
            err instanceof Error ? err.message : String(err)
          }`,
        })
      );
    }
  }

  public static buildPayloadViewer(rawBody: string, traceId: string | null, filenameBase: string): HTMLElement {
    const bodyStr = rawBody || '';
    const prettified = prettifyPayload(bodyStr);
    const bytes = new TextEncoder().encode(bodyStr).length;
    const sizeLabel =
      bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1048576).toFixed(2)} MB`;
    const linesCount = bodyStr === '' ? 0 : bodyStr.split(/\r?\n/).length;

    let showPretty = prettified.changed;
    let searchTerm = '';

    const prettyBtn = el('button', {
      type: 'button',
      'aria-pressed': String(showPretty),
      textContent: 'Pretty',
    });
    const rawBtn = el('button', {
      type: 'button',
      'aria-pressed': String(!showPretty),
      textContent: 'Raw',
    });

    const copyBtn = el(
      'button',
      { className: 'ih-modal-btn', type: 'button' },
      createSvgIcon('copy', 13),
      'Copy'
    );
    const downloadBtn = el(
      'button',
      { className: 'ih-modal-btn', type: 'button', textContent: 'Download Body' }
    );
    const searchInput = el('input', {
      className: 'ih-payload-search',
      type: 'search',
      placeholder: 'Filter lines...',
      'aria-label': 'Filter payload lines',
    }) as HTMLInputElement;

    const codePre = el('pre', { className: 'ih-modal-code' });

    const renderCode = () => {
      const activeText = showPretty ? prettified.text : bodyStr;
      prettyBtn.setAttribute('aria-pressed', String(showPretty));
      rawBtn.setAttribute('aria-pressed', String(!showPretty));
      if (!activeText) {
        codePre.textContent = '(Empty Payload)';
        return;
      }
      if (!searchTerm.trim()) {
        codePre.textContent = activeText;
        return;
      }
      const q = searchTerm.toLowerCase();
      const matched = activeText
        .split(/\r?\n/)
        .filter((line) => line.toLowerCase().includes(q));
      codePre.textContent = matched.length ? matched.join('\n') : '(No matching lines)';
    };

    prettyBtn.addEventListener('click', () => {
      showPretty = true;
      renderCode();
    });
    rawBtn.addEventListener('click', () => {
      showPretty = false;
      renderCode();
    });
    searchInput.addEventListener('input', () => {
      searchTerm = searchInput.value;
      renderCode();
    });
    copyBtn.addEventListener('click', () => {
      const content = showPretty ? prettified.text : bodyStr;
      navigator.clipboard?.writeText(content).catch(() => {});
      clearAndAppend(copyBtn, createSvgIcon('check', 13), 'Copied');
    });
    downloadBtn.addEventListener('click', () => {
      downloadTextFile(bodyStr, prettified.type, filenameBase);
    });

    const toolbar = el(
      'div',
      { className: 'ih-modal-payload-toolbar' },
      el('div', { className: 'ih-segmented' }, prettyBtn, rawBtn),
      copyBtn,
      downloadBtn,
      traceId
        ? (() => {
            const archiveBtn = el('button', {
              className: 'ih-modal-btn',
              type: 'button',
              textContent: 'Trace Archive',
            });
            archiveBtn.addEventListener('click', async () => {
              const ext = this.urlExtension ? `${this.urlExtension.replace(/^\/+|\/+$/g, '')}/` : '';
              const resp = await CpiApiClient.fetch<string>(
                `/${ext}Operations/com.sap.it.op.tmn.commands.dashboard.webui.GetTraceArchiveCommand?traceIds=${encodeURIComponent(
                  traceId
                )}`,
                { headers: { Accept: 'application/xml, */*' }, urlExtension: this.urlExtension }
              ).catch(() => '');
              const m = String(resp).match(/<payload>([\s\S]*?)<\/payload>/);
              if (m?.[1]) {
                window.open(`data:application/zip;base64,${m[1]}`);
              }
            });
            return archiveBtn;
          })()
        : null,
      searchInput,
      el('span', {
        className: 'ih-payload-meta',
        textContent: `${prettified.type.toUpperCase()} · ${linesCount} lines · ${sizeLabel}`,
      })
    );

    renderCode();
    return el('div', { className: 'ih-modal-payload-container' }, toolbar, codePre);
  }

  private static async buildResponseTab(
    step: CpiTraceRunStep,
    ctx: CpiQueryContext,
    isStale: () => boolean
  ): Promise<HTMLElement> {
    const callStep = findCallStep(step, this.rawSteps) || step;
    const subSteps = findCallSubSteps(callStep, this.rawSteps);
    const propsMap: Record<string, string> = {};

    for (const run of [callStep, ...subSteps]) {
      if (run.ChildCount === undefined || !run.RunId) continue;
      const list = await fetchRunStepProperties(run.RunId, run.ChildCount, ctx).catch(() => []);
      if (isStale()) return el('div');
      for (const item of list) {
        if (propsMap[item.Name] === undefined) {
          propsMap[item.Name] = item.Value;
        }
      }
    }

    let responseTrace: CpiRunStepTrace | null = null;
    for (const run of subSteps) {
      if (run.ChildCount === undefined || !run.RunId) continue;
      const tr = await fetchStepTraceBundle(run.RunId, run.ChildCount, ctx).catch(() => null);
      if (isStale()) return el('div');
      if (tr?.headers.some((h) => /_MessageType$/.test(h.Name) && h.Value === 'RECEIVER_OUTBOUND')) {
        responseTrace = tr;
      }
    }

    const traceHeader = (name: string) => responseTrace?.headers.find((h) => h.Name === name)?.Value;

    let body: string | null = null;
    let bodySource = '';

    const attachmentsMatches = [
      ...String(propsMap['Attachments'] ?? '').matchAll(/AttachmentName=([^,}]+),\s*AttachmentURI=([^,}\]]+)/g),
    ];
    const bodyAttachment = attachmentsMatches.find((m) => /Response_Body$/i.test(m[1]?.trim() || ''));
    if (bodyAttachment?.[2]) {
      body = await fetchAttachmentBody(bodyAttachment[2].trim(), ctx).catch(() => null);
      if (isStale()) return el('div');
      if (body !== null) bodySource = `Logged by adapter (attachment ${bodyAttachment[1]!.trim()})`;
    }
    if (body === null && propsMap['ResponseBody'] !== undefined) {
      body = propsMap['ResponseBody'];
      bodySource = 'Logged by adapter';
    }
    if (body === null && responseTrace?.body) {
      body = responseTrace.body;
      bodySource = 'Trace of the response';
    }
    if (body === null) {
      const anchor = subSteps[subSteps.length - 1] || callStep;
      const nextCandidates = findNextExecutedSteps(anchor, this.allSteps).filter(
        (r) => r.ModelStepId !== callStep.ModelStepId
      );
      for (const candidate of nextCandidates.slice(0, 5)) {
        if (candidate.ChildCount === undefined || !candidate.RunId) continue;
        const tr = await fetchStepTraceBundle(candidate.RunId, candidate.ChildCount, ctx).catch(() => null);
        if (isStale()) return el('div');
        if (tr) {
          body = tr.body;
          bodySource = `Content before next step "${candidate.ModelStepId || candidate.StepId}"`;
          break;
        }
      }
    }

    const status = propsMap['HTTPStatusCode'] ?? traceHeader('CamelHttpResponseCode');
    const statusText = traceHeader('CamelHttpResponseText');
    const responseHeaders =
      propsMap['HTTPResponseHeaders'] !== undefined
        ? parseHeaderLines(propsMap['HTTPResponseHeaders'])
        : null;
    const requestHeaders =
      propsMap['HTTPRequestHeaders'] !== undefined
        ? parseHeaderLines(propsMap['HTTPRequestHeaders'])
        : null;

    const shown = new Set([
      'Activities',
      'TraceIds',
      'Attachments',
      'Name',
      'ResponseBody',
      'HTTPStatusCode',
      'HTTPResponseHeaders',
      'HTTPRequestHeaders',
      'RealDestinationUrl',
    ]);
    const extra = Object.entries(propsMap)
      .filter(([name]) => !shown.has(name))
      .map(([Name, Value]) => ({ Name, Value }));

    if (!subSteps.length && status === undefined && body === null) {
      return el('div', { className: 'ih-modal-empty', textContent: 'This step logged no call to a receiver.' });
    }

    const summaryRows: CpiKeyValueItem[] = [
      { Name: 'Status', Value: status === undefined ? 'unknown' : [status, statusText].filter(Boolean).join(' ') },
      ...(propsMap['RealDestinationUrl'] ? [{ Name: 'URL', Value: propsMap['RealDestinationUrl'] }] : []),
      { Name: 'Body', Value: body === null ? 'not logged' : bodySource },
    ];

    const wrapper = el('div');
    wrapper.appendChild(el('div', { className: 'ih-modal-section-title', textContent: 'Call Summary' }));
    wrapper.appendChild(this.buildKeyValueTable(summaryRows, false));

    if (body !== null) {
      wrapper.appendChild(el('div', { className: 'ih-modal-section-title', textContent: 'Response Body' }));
      wrapper.appendChild(
        this.buildPayloadViewer(body, null, `response_${callStep.RunId}_${callStep.ChildCount}`)
      );
    }

    wrapper.appendChild(el('div', { className: 'ih-modal-section-title', textContent: 'Response Headers' }));
    wrapper.appendChild(this.buildKeyValueTable(responseHeaders ?? responseTrace?.headers ?? []));

    if (requestHeaders) {
      wrapper.appendChild(el('div', { className: 'ih-modal-section-title', textContent: 'Request Headers' }));
      wrapper.appendChild(this.buildKeyValueTable(requestHeaders));
    }

    if (extra.length) {
      wrapper.appendChild(el('div', { className: 'ih-modal-section-title', textContent: 'More from Adapter' }));
      wrapper.appendChild(this.buildKeyValueTable(extra));
    }

    return wrapper;
  }

  private static async buildChangesTab(
    step: CpiTraceRunStep,
    runId: string,
    childCount: number,
    ctx: CpiQueryContext,
    isStale: () => boolean
  ): Promise<HTMLElement> {
    const before = await fetchStepTraceBundle(runId, childCount, ctx).catch(() => null);
    if (isStale()) return el('div');
    if (!before) {
      return el('div', {
        className: 'ih-modal-empty',
        textContent: 'No trace for this step; nothing to compare.',
      });
    }

    let after: CpiRunStepTrace | null = null;
    let nextStep: CpiTraceRunStep | null = null;
    for (const candidate of findNextExecutedSteps(step, this.allSteps).slice(0, 5)) {
      if (candidate.ChildCount === undefined) continue;
      const candRunId = candidate.RunId || runId;
      after = await fetchStepTraceBundle(candRunId, candidate.ChildCount, ctx).catch(() => null);
      if (isStale()) return el('div');
      if (after) {
        nextStep = candidate;
        break;
      }
    }

    if (!after || !nextStep) {
      return el('div', {
        className: 'ih-modal-empty',
        textContent: 'This is the last traced step of the run; no following step to compare with.',
      });
    }

    const fmtList = (list: CpiKeyValueItem[]) =>
      [...list]
        .sort((a, b) => a.Name.localeCompare(b.Name))
        .map((item) => `${item.Name}: ${item.Value ?? ''}`)
        .join('\n');

    const views: Record<'body' | 'headers' | 'properties', { a: string; b: string }> = {
      body: { a: prettifyPayload(before.body).text, b: prettifyPayload(after.body).text },
      headers: { a: fmtList(before.headers), b: fmtList(after.headers) },
      properties: { a: fmtList(before.properties), b: fmtList(after.properties) },
    };

    const changedParts = (Object.keys(views) as Array<'body' | 'headers' | 'properties'>).filter(
      (k) => views[k].a !== views[k].b
    );

    let activeView: 'body' | 'headers' | 'properties' = changedParts[0] || 'body';
    const diffContainer = el('div', { className: 'ih-diff-box' });

    const buttons: Record<string, HTMLButtonElement> = {};
    const segmented = el('div', { className: 'ih-segmented' });

    const renderDiff = () => {
      for (const [k, btn] of Object.entries(buttons)) {
        btn.setAttribute('aria-pressed', String(k === activeView));
      }
      const { a, b } = views[activeView];
      const summary = computeLineDiff(a, b);
      if (!summary.changed) {
        clearAndAppend(
          diffContainer,
          el('div', { className: 'ih-modal-empty', textContent: `No changes in ${activeView}.` })
        );
        return;
      }
      const rows = summary.lines.map((line) => {
        const cls =
          line.kind === 'added'
            ? 'ih-diff-line ih-diff-line-added'
            : line.kind === 'removed'
              ? 'ih-diff-line ih-diff-line-removed'
              : 'ih-diff-line';
        const prefix = line.kind === 'added' ? '+' : line.kind === 'removed' ? '-' : ' ';
        return el(
          'div',
          { className: cls },
          el('span', { className: 'ih-diff-gutter', textContent: prefix }),
          el('span', { textContent: line.text })
        );
      });
      clearAndAppend(diffContainer, ...rows);
    };

    for (const key of ['body', 'headers', 'properties'] as const) {
      const label = key.charAt(0).toUpperCase() + key.slice(1) + (views[key].a !== views[key].b ? ' *' : '');
      const btn = el('button', { type: 'button', textContent: label }) as HTMLButtonElement;
      btn.addEventListener('click', () => {
        activeView = key;
        renderDiff();
      });
      buttons[key] = btn;
      segmented.appendChild(btn);
    }

    const nextLabel = nextStep.ModelStepId || nextStep.StepId;
    const summaryText = changedParts.length
      ? `Changed: ${changedParts.join(', ')} (before "${nextLabel}")`
      : `No changes in body, headers, or properties (before "${nextLabel}")`;

    const toolbar = el(
      'div',
      { className: 'ih-modal-payload-toolbar' },
      segmented,
      el('span', { className: 'ih-payload-meta', textContent: summaryText })
    );

    renderDiff();
    return el('div', { className: 'ih-modal-payload-container' }, toolbar, diffContainer);
  }

  public static buildKeyValueTable(items: CpiKeyValueItem[], sortByName = true): HTMLElement {
    if (!items || items.length === 0) {
      return el('div', { className: 'ih-modal-empty', textContent: 'No entries found.' });
    }

    const list = sortByName
      ? [...items].sort((a, b) => a.Name.toLowerCase().localeCompare(b.Name.toLowerCase()))
      : items;

    const tbody = el('tbody');
    for (const item of list) {
      tbody.appendChild(
        el(
          'tr',
          undefined,
          el('td', { className: 'ih-modal-key-cell', textContent: item.Name }),
          el('td', { textContent: String(item.Value ?? '') })
        )
      );
    }

    return el(
      'table',
      { className: 'ih-modal-table' },
      el('thead', undefined, el('tr', undefined, el('th', { textContent: 'Name' }), el('th', { textContent: 'Value' }))),
      tbody
    );
  }

  private static buildInfoTable(step: CpiTraceRunStep, runId: string): HTMLElement {
    const startMs = parseODataTimestampMs(step.StepStart);
    const stopMs = parseODataTimestampMs(step.StepStop);
    const startStr = startMs !== null ? new Date(startMs).toISOString() : '-';
    const stopStr = stopMs !== null ? new Date(stopMs).toISOString() : '-';
    const durationMs =
      startMs !== null && stopMs !== null && stopMs >= startMs ? `${stopMs - startMs} ms` : '-';

    const rows: CpiKeyValueItem[] = [
      { Name: 'ModelStepId', Value: step.ModelStepId || '-' },
      { Name: 'StepId', Value: step.StepId || '-' },
      { Name: 'RunId', Value: runId || '-' },
      { Name: 'ChildCount', Value: step.ChildCount !== undefined ? String(step.ChildCount) : '-' },
      { Name: 'BranchId', Value: step.BranchId || '-' },
      { Name: 'Start Time', Value: startStr },
      { Name: 'End Time', Value: stopStr },
      { Name: 'Duration', Value: durationMs },
      { Name: 'Error', Value: step.Error ? (typeof step.Error === 'string' ? step.Error : 'True') : 'None' },
    ];

    return this.buildKeyValueTable(rows, false);
  }
}
