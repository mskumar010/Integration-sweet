/**
 * Big-Screen Floating Modal for CPI Helper Inline Trace Details.
 * Rendered centered on screen with backdrop blur.
 * Recreates exact CPI Helper tabbed inspection view.
 */

import { CpiApiClient } from '../cpi/api';
import { ICONS, renderSvg } from './icons';
import modalCss from './traceModal.css';
import type { CpiTraceRunStep } from '../cpi/messages';

export interface TraceModalOptions {
  step: CpiTraceRunStep;
  runId: string;
  allSteps: CpiTraceRunStep[];
  urlExtension?: string;
}

export class TraceModal {
  private static hostEl: HTMLElement | null = null;
  private static keydownListener: ((e: KeyboardEvent) => void) | null = null;
  private static activeStep: CpiTraceRunStep | null = null;
  private static activeRunId = '';
  private static allSteps: CpiTraceRunStep[] = [];
  private static urlExtension = '';
  private static activeTab = 'properties';
  private static loadRequestId = 0;

  public static async show(options: TraceModalOptions): Promise<void> {
    this.activeStep = options.step;
    this.activeRunId = options.runId;
    this.allSteps = (options.allSteps && options.allSteps.length > 0) ? options.allSteps : [options.step];
    this.urlExtension = options.urlExtension || '';

    this.mount();
    await this.renderContent();
  }

  public static hide(): void {
    if (this.keydownListener) {
      window.removeEventListener('keydown', this.keydownListener);
      this.keydownListener = null;
    }
    if (this.hostEl) {
      this.hostEl.remove();
      this.hostEl = null;
    }
  }

  private static mount(): void {
    this.hide();

    const host = document.createElement('div');
    host.id = 'ih-trace-modal-root';
    const shadow = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = modalCss;
    shadow.appendChild(style);

    const backdrop = document.createElement('div');
    backdrop.className = 'ih-modal-backdrop';
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) this.hide();
    });

    const dialog = document.createElement('div');
    dialog.className = 'ih-modal-dialog';
    backdrop.appendChild(dialog);
    shadow.appendChild(backdrop);

    document.body.appendChild(host);
    this.hostEl = host;

    // Esc closes modal
    this.keydownListener = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        this.hide();
      }
    };
    window.addEventListener('keydown', this.keydownListener);
  }

  private static async renderContent(): Promise<void> {
    if (!this.hostEl || !this.hostEl.shadowRoot || !this.activeStep) return;

    const dialog = this.hostEl.shadowRoot.querySelector('.ih-modal-dialog');
    if (!dialog) return;

    const step = this.activeStep;
    if (this.activeTab === 'error' && !step.Error) {
      this.activeTab = 'properties';
    }
    const stepName = step.ModelStepId || step.StepId || 'Step';
    const currentIndex = this.allSteps.findIndex(
      (s) =>
        (step.ChildCount !== undefined && s.ChildCount === step.ChildCount) ||
        (s.ModelStepId && s.ModelStepId === step.ModelStepId) ||
        (s.StepId && s.StepId === step.StepId)
    );
    const hasPrev = currentIndex > 0;
    const hasNext = currentIndex >= 0 && currentIndex < this.allSteps.length - 1;

    dialog.innerHTML = `
      <div class="ih-modal-header">
        <div class="ih-modal-title-area">
          <span class="ih-modal-title">CPI Helper - Content Before Step</span>
          <span class="ih-modal-step-badge">${this.escapeHtml(stepName)}</span>
        </div>
        <button class="ih-modal-close-btn" id="ih-modal-btn-close" title="Close Modal">
          ${renderSvg(ICONS.close, 18)}
        </button>
      </div>

      <div class="ih-modal-tabs-bar">
        <button class="ih-modal-tab-btn ${this.activeTab === 'properties' ? 'ih-active' : ''}" data-tab="properties">Properties</button>
        <button class="ih-modal-tab-btn ${this.activeTab === 'headers' ? 'ih-active' : ''}" data-tab="headers">Headers</button>
        <button class="ih-modal-tab-btn ${this.activeTab === 'body' ? 'ih-active' : ''}" data-tab="body">Body</button>
        <button class="ih-modal-tab-btn ${this.activeTab === 'log' ? 'ih-active' : ''}" data-tab="log">Log</button>
        <button class="ih-modal-tab-btn ${this.activeTab === 'info' ? 'ih-active' : ''}" data-tab="info">Info</button>
        ${step.Error ? `<button class="ih-modal-tab-btn ${this.activeTab === 'error' ? 'ih-active' : ''}" data-tab="error" style="color: #c11f1f;">Error</button>` : ''}
      </div>

      <div class="ih-modal-body" id="ih-modal-tab-content">
        <div style="padding: 24px; text-align: center; color: #556b82;">
          ${renderSvg(ICONS.refresh, 24, 2, 'ih-spin')}
          <div style="margin-top: 8px;">Loading trace data...</div>
        </div>
      </div>

      <div class="ih-modal-footer">
        <div class="ih-modal-nav-group">
          <button class="ih-modal-btn" id="ih-modal-btn-prev" ${!hasPrev ? 'disabled' : ''}>
            ${renderSvg(ICONS.chevronLeft, 14)} Prev Step
          </button>
          <button class="ih-modal-btn" id="ih-modal-btn-next" ${!hasNext ? 'disabled' : ''}>
            Next Step ${renderSvg(ICONS.chevronRight, 14)}
          </button>
        </div>
        <button class="ih-modal-btn ih-modal-btn-primary" id="ih-modal-btn-close-footer">
          Close
        </button>
      </div>
    `;

    // Event listeners
    dialog.querySelector('#ih-modal-btn-close')?.addEventListener('click', () => this.hide());
    dialog.querySelector('#ih-modal-btn-close-footer')?.addEventListener('click', () => this.hide());

    dialog.querySelector('#ih-modal-btn-prev')?.addEventListener('click', () => {
      if (hasPrev && this.allSteps[currentIndex - 1]) {
        this.activeStep = this.allSteps[currentIndex - 1]!;
        this.renderContent();
      }
    });

    dialog.querySelector('#ih-modal-btn-next')?.addEventListener('click', () => {
      if (hasNext && this.allSteps[currentIndex + 1]) {
        this.activeStep = this.allSteps[currentIndex + 1]!;
        this.renderContent();
      }
    });

    dialog.querySelectorAll('.ih-modal-tab-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const targetTab = (e.currentTarget as HTMLElement).getAttribute('data-tab');
        if (targetTab) {
          this.activeTab = targetTab;
          this.renderContent();
        }
      });
    });

    // Fetch tab data
    await this.loadActiveTabData();
  }

  private static async loadActiveTabData(): Promise<void> {
    if (!this.hostEl || !this.hostEl.shadowRoot || !this.activeStep) return;

    const contentEl = this.hostEl.shadowRoot.querySelector<HTMLElement>('#ih-modal-tab-content');
    if (!contentEl) return;

    const requestId = ++this.loadRequestId;
    const currentTab = this.activeTab;
    const step = this.activeStep;
    const runId = this.activeRunId;
    const normalizedExt = this.urlExtension ? this.urlExtension.replace(/^\/+|\/+$/g, '') : '';
    const baseExt = normalizedExt ? `${normalizedExt}/` : '';

    try {
      if (this.activeTab === 'info') {
        contentEl.innerHTML = this.renderInfoTable(step, runId);
        return;
      }

      if (this.activeTab === 'error') {
        const errorText =
          typeof step.Error === 'string'
            ? step.Error
            : step.Error
              ? 'Error occurred during step execution.'
              : 'No error details recorded.';
        contentEl.innerHTML = `
          <div style="background: #ffeaf4; border: 1px solid #e90b0b; border-radius: 4px; padding: 16px; color: #c11f1f; font-family: monospace; font-size: 13px; white-space: pre-wrap;">
            ${this.escapeHtml(errorText)}
          </div>
        `;
        return;
      }

      // Fetch trace messages for step
      const traceMsgUrl = `/${baseExt}odata/api/v1/MessageProcessingLogRunSteps(RunId='${runId}',ChildCount=${step.ChildCount ?? 1})/TraceMessages?$format=json`;
      const traceResp = await CpiApiClient.fetch<{ d: { results: Array<{ TraceId: string }> } }>(traceMsgUrl).catch(() => null);

      if (this.loadRequestId !== requestId || this.activeTab !== currentTab || this.activeStep !== step) {
        return;
      }

      const traceId = traceResp?.d?.results?.[0]?.TraceId;

      if (!traceId) {
        if (this.activeTab === 'log') {
          await this.renderLogTab(contentEl, runId, step.ChildCount ?? 0, baseExt, requestId);
        } else {
          contentEl.innerHTML = `<div style="padding: 24px; text-align: center; color: #556b82;">No trace payload or headers found for step (trace may have expired or was deactivated).</div>`;
        }
        return;
      }

      if (this.activeTab === 'properties') {
        const propsUrl = `/${baseExt}odata/api/v1/TraceMessages(${traceId})/ExchangeProperties?$format=json`;
        const propsResp = await CpiApiClient.fetch<{ d: { results: Array<{ Name: string; Value: string }> } }>(propsUrl);
        if (this.loadRequestId !== requestId || this.activeTab !== currentTab || this.activeStep !== step) return;
        contentEl.innerHTML = this.renderKeyValueTable(propsResp?.d?.results || []);
      } else if (this.activeTab === 'headers') {
        const headersUrl = `/${baseExt}odata/api/v1/TraceMessages(${traceId})/Properties?$format=json`;
        const headersResp = await CpiApiClient.fetch<{ d: { results: Array<{ Name: string; Value: string }> } }>(headersUrl);
        if (this.loadRequestId !== requestId || this.activeTab !== currentTab || this.activeStep !== step) return;
        contentEl.innerHTML = this.renderKeyValueTable(headersResp?.d?.results || []);
      } else if (this.activeTab === 'body') {
        const bodyUrl = `/${baseExt}odata/api/v1/TraceMessages(${traceId})/$value`;
        const bodyText = await CpiApiClient.fetch<string>(bodyUrl, { headers: { Accept: '*/*' } });
        if (this.loadRequestId !== requestId || this.activeTab !== currentTab || this.activeStep !== step) return;
        contentEl.innerHTML = `
          <div class="ih-modal-payload-container">
            <div class="ih-modal-payload-toolbar">
              <span style="font-size: 11px; color: #556b82; font-weight: 600;">Message Body / Payload Before Step</span>
              <button class="ih-modal-btn" id="ih-modal-btn-copy-body">
                ${renderSvg(ICONS.copy, 13)} Copy Payload
              </button>
            </div>
            <pre class="ih-modal-code">${this.escapeHtml(bodyText || '(Empty Payload)')}</pre>
          </div>
        `;

        contentEl.querySelector('#ih-modal-btn-copy-body')?.addEventListener('click', () => {
          if (navigator.clipboard?.writeText) {
            navigator.clipboard.writeText(bodyText || '').catch(() => {});
          }
          const btn = contentEl.querySelector('#ih-modal-btn-copy-body') as HTMLElement | null;
          if (btn) btn.innerHTML = `${renderSvg(ICONS.check, 13)} Copied!`;
        });
      } else if (this.activeTab === 'log') {
        await this.renderLogTab(contentEl, runId, step.ChildCount ?? 0, baseExt, requestId);
      }
    } catch (err) {
      if (this.loadRequestId !== requestId || this.activeTab !== currentTab || this.activeStep !== step) return;
      contentEl.innerHTML = `
        <div style="padding: 24px; text-align: center; color: #c11f1f;">
          Failed to load step details: ${this.escapeHtml(err instanceof Error ? err.message : String(err))}
        </div>
      `;
    }
  }

  private static async renderLogTab(
    container: HTMLElement,
    runId: string,
    childCount: number,
    baseExt: string,
    requestId?: number
  ): Promise<void> {
    const logUrl = `/${baseExt}odata/api/v1/MessageProcessingLogRunSteps(RunId='${runId}',ChildCount=${childCount})/?$expand=RunStepProperties&$format=json`;
    const resp = await CpiApiClient.fetch<{ d: { RunStepProperties?: { results: Array<{ Name: string; Value: string }> } } }>(logUrl).catch(() => null);
    if (requestId !== undefined && (this.loadRequestId !== requestId || this.activeTab !== 'log')) return;
    const list = resp?.d?.RunStepProperties?.results || [];
    container.innerHTML = this.renderKeyValueTable(list);
  }

  private static renderKeyValueTable(items: Array<{ Name: string; Value: string }>): string {
    if (!items || items.length === 0) {
      return `<div style="padding: 24px; text-align: center; color: #556b82;">No entries found.</div>`;
    }

    const sorted = [...items].sort((a, b) => a.Name.toLowerCase().localeCompare(b.Name.toLowerCase()));
    return `
      <table class="ih-modal-table">
        <thead>
          <tr>
            <th style="width: 35%;">Name</th>
            <th>Value</th>
          </tr>
        </thead>
        <tbody>
          ${sorted
            .map(
              (item) => `
            <tr>
              <td style="font-weight: 600; color: #0070f2;">${this.escapeHtml(item.Name)}</td>
              <td>${this.escapeHtml(String(item.Value ?? ''))}</td>
            </tr>
          `
            )
            .join('')}
        </tbody>
      </table>
    `;
  }

  private static renderInfoTable(step: CpiTraceRunStep, runId: string): string {
    let startStr = '-';
    let stopStr = '-';
    let durationMs = '-';

    if (step.StepStart) {
      const match = step.StepStart.match(/\d+/);
      if (match) startStr = new Date(parseInt(match[0]!, 10)).toISOString();
    }
    if (step.StepStop) {
      const match = step.StepStop.match(/\d+/);
      if (match) stopStr = new Date(parseInt(match[0]!, 10)).toISOString();
    }
    if (step.StepStart && step.StepStop) {
      const s = parseInt(step.StepStart.match(/\d+/)?.[0] || '0', 10);
      const e = parseInt(step.StepStop.match(/\d+/)?.[0] || '0', 10);
      if (e >= s) durationMs = `${e - s} ms`;
    }

    const rows = [
      { name: 'ModelStepId', value: step.ModelStepId || '-' },
      { name: 'StepId', value: step.StepId || '-' },
      { name: 'RunId', value: runId },
      { name: 'ChildCount', value: step.ChildCount !== undefined ? String(step.ChildCount) : '-' },
      { name: 'BranchId', value: step.BranchId || '-' },
      { name: 'Start Time', value: startStr },
      { name: 'End Time', value: stopStr },
      { name: 'Duration', value: durationMs },
      { name: 'Error', value: step.Error ? (typeof step.Error === 'string' ? step.Error : 'True') : 'None' },
    ];

    return `
      <table class="ih-modal-table">
        <thead>
          <tr>
            <th style="width: 35%;">Property</th>
            <th>Value</th>
          </tr>
        </thead>
        <tbody>
          ${rows
            .map(
              (r) => `
            <tr>
              <td style="font-weight: 600; color: #0070f2;">${this.escapeHtml(r.name)}</td>
              <td>${this.escapeHtml(r.value)}</td>
            </tr>
          `
            )
            .join('')}
        </tbody>
      </table>
    `;
  }

  private static escapeHtml(str: unknown): string {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }
}

