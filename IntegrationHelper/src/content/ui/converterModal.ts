/**
 * Shadow DOM In-Page Split-Pane XML <-> JSON Converter Modal.
 * Top direction selector ("XML -> JSON" | "JSON -> XML") drives
 * a clean side-by-side Left Input / Right Output workflow on top of SAP UI.
 */

import {
  formatJsonPayload,
  formatXmlPayload,
  jsonToXml,
  xmlToJson,
} from '../../common/xmlJsonConverter';
import { createSvgIcon, downloadTextFile, el } from './dom';
import { attachShadowStylesheet } from './shadowStyles';

export type ConverterDirection = 'xml-to-json' | 'json-to-xml' | 'time';

export interface ConvertedTimestamp {
  unixMs: number;
  unixSec: number;
  isoUtc: string;
  localFormatted: string;
}

/**
 * Parses either Unix seconds (<=10 digits), Unix milliseconds (>10 digits), or ISO/date string.
 */
export function convertTimestampInput(raw: string): ConvertedTimestamp | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  let ms: number;
  if (/^-?\d+$/.test(trimmed)) {
    const num = Number(trimmed);
    if (!Number.isFinite(num)) return null;
    ms = trimmed.replace('-', '').length <= 10 ? num * 1000 : num;
  } else {
    ms = Date.parse(trimmed);
  }
  if (!Number.isFinite(ms)) return null;

  const d = new Date(ms);
  return {
    unixMs: ms,
    unixSec: Math.floor(ms / 1000),
    isoUtc: d.toISOString(),
    localFormatted: d.toLocaleString(),
  };
}

export interface ConverterModalOptions {
  theme?: 'light' | 'dark';
  initialDirection?: ConverterDirection;
  initialInput?: string;
}

const MODAL_EXTRA_CSS = `
.ih-conv-topbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 14px;
  background: var(--ih-m-bg);
  border-bottom: 1px solid var(--ih-m-border);
}
.ih-conv-seg {
  display: inline-flex;
  border: 1px solid var(--ih-m-border);
  border-radius: 6px;
  overflow: hidden;
  background: var(--ih-m-bg-alt);
}
.ih-conv-seg-btn {
  border: none;
  background: transparent;
  color: var(--ih-m-muted);
  font-size: 12px;
  font-weight: 600;
  padding: 5px 12px;
  cursor: pointer;
}
.ih-conv-seg-btn.ih-active {
  background: var(--ih-m-accent);
  color: #ffffff;
}
.ih-conv-split {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
  padding: 12px 14px;
  background: var(--ih-m-bg-alt);
}
@media (max-width: 760px) {
  .ih-conv-split {
    grid-template-columns: 1fr;
  }
}
.ih-conv-pane {
  display: flex;
  flex-direction: column;
  min-height: 0;
  border: 1px solid var(--ih-m-border);
  border-radius: 6px;
  background: var(--ih-m-bg);
  overflow: hidden;
}
.ih-conv-pane-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 7px 10px;
  background: var(--ih-m-bg-alt);
  border-bottom: 1px solid var(--ih-m-border);
}
.ih-conv-pane-title {
  font-size: 11.5px;
  font-weight: 700;
  letter-spacing: 0.3px;
  text-transform: uppercase;
  color: var(--ih-m-text);
}
.ih-conv-pane-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  align-items: center;
}
.ih-conv-err {
  padding: 6px 10px;
  background: var(--ih-m-err-bg);
  color: var(--ih-m-err);
  border-bottom: 1px solid rgba(193, 31, 31, 0.25);
  font-size: 11.5px;
  font-family: monospace;
}
.ih-conv-textarea {
  flex: 1;
  width: 100%;
  min-height: 220px;
  resize: none;
  border: none;
  outline: none;
  padding: 12px;
  background: var(--ih-m-bg-code);
  color: var(--ih-m-text);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12.5px;
  line-height: 1.5;
  box-sizing: border-box;
}
`;

const SAMPLE_XML = `<Order id="42">\n  <Customer type="vip">Acme Corp</Customer>\n  <Item>Adapter</Item>\n  <Item>Filter</Item>\n</Order>`;
const SAMPLE_JSON = `{\n  "Order": {\n    "@id": "42",\n    "Customer": {\n      "@type": "vip",\n      "#text": "Acme Corp"\n    },\n    "Item": [\n      "Adapter",\n      "Filter"\n    ]\n  }\n}`;

export class ConverterModal {
  private static activeInstance: ConverterModal | null = null;
  private hostEl: HTMLDivElement;
  private shadow: ShadowRoot;
  private lifecycle = new AbortController();

  private direction: ConverterDirection;
  private pretty = true;
  private autoConvert = true;

  private xmlToJsonBtn!: HTMLButtonElement;
  private jsonToXmlBtn!: HTMLButtonElement;
  private timeBtn!: HTMLButtonElement;
  private swapBtn!: HTMLButtonElement;
  private convertActionsGroup!: HTMLElement;
  private splitContainer!: HTMLElement;
  private timePanel!: HTMLElement;
  private timeTimer: number | null = null;
  private prettyBtn!: HTMLButtonElement;
  private inputTitleEl!: HTMLElement;
  private outputTitleEl!: HTMLElement;
  private inputEl!: HTMLTextAreaElement;
  private outputEl!: HTMLTextAreaElement;
  private errorEl!: HTMLElement;
  private metaEl!: HTMLElement;

  private constructor(options: ConverterModalOptions) {
    this.direction = options.initialDirection || 'xml-to-json';

    this.hostEl = document.createElement('div');
    this.hostEl.id = 'ih-converter-modal-host';
    this.hostEl.setAttribute('data-theme', options.theme || 'light');
    this.shadow = this.hostEl.attachShadow({ mode: 'open' });
    attachShadowStylesheet(this.shadow, 'traceModal.css');

    const extraStyle = document.createElement('style');
    extraStyle.textContent = MODAL_EXTRA_CSS;
    this.shadow.appendChild(extraStyle);

    this.buildShell();
    document.body.appendChild(this.hostEl);

    if (options.initialInput) {
      this.inputEl.value = options.initialInput;
      this.runConvert();
    }

    document.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          this.close();
        }
      },
      { signal: this.lifecycle.signal }
    );
  }

  public static open(options: ConverterModalOptions = {}): ConverterModal {
    ConverterModal.closeActive();
    ConverterModal.activeInstance = new ConverterModal(options);
    return ConverterModal.activeInstance;
  }

  public static closeActive(): void {
    ConverterModal.activeInstance?.close();
    ConverterModal.activeInstance = null;
  }

  public static isOpen(): boolean {
    return ConverterModal.activeInstance !== null;
  }

  private setDirection(next: ConverterDirection): void {
    this.direction = next;
    this.syncDirectionUi();
    if (next === 'time') {
      this.startClockTimer();
      return;
    }
    this.stopClockTimer();
    if (this.inputEl.value.trim()) {
      this.runConvert();
    } else {
      this.setError(null);
      this.outputEl.value = '';
      this.updateOutputMeta();
    }
  }

  private startClockTimer(): void {
    if (this.timeTimer !== null) return;
    this.updateClockDisplay();
    this.timeTimer = window.setInterval(() => this.updateClockDisplay(), 1000);
  }

  private stopClockTimer(): void {
    if (this.timeTimer !== null) {
      clearInterval(this.timeTimer);
      this.timeTimer = null;
    }
  }

  private updateClockDisplay = (): void => {
    const utcEl = this.shadow.getElementById('ih-conv-live-utc');
    const localEl = this.shadow.getElementById('ih-conv-live-local');
    if (!utcEl || !localEl) return;
    const now = new Date();
    utcEl.textContent = `UTC: ${now.toISOString()}`;
    localEl.textContent = `Local: ${now.toLocaleString()}`;
  };

  private syncDirectionUi(): void {
    const isXmlToJson = this.direction === 'xml-to-json';
    const isJsonToXml = this.direction === 'json-to-xml';
    const isTime = this.direction === 'time';
    this.xmlToJsonBtn.className = `ih-conv-seg-btn${isXmlToJson ? ' ih-active' : ''}`;
    this.jsonToXmlBtn.className = `ih-conv-seg-btn${isJsonToXml ? ' ih-active' : ''}`;
    this.timeBtn.className = `ih-conv-seg-btn${isTime ? ' ih-active' : ''}`;
    this.xmlToJsonBtn.setAttribute('aria-pressed', String(isXmlToJson));
    this.jsonToXmlBtn.setAttribute('aria-pressed', String(isJsonToXml));
    this.timeBtn.setAttribute('aria-pressed', String(isTime));

    this.convertActionsGroup.style.display = isTime ? 'none' : 'inline-flex';
    this.splitContainer.style.display = isTime ? 'none' : 'grid';
    this.timePanel.style.display = isTime ? 'block' : 'none';
    if (this.swapBtn) this.swapBtn.disabled = isTime;

    this.inputTitleEl.textContent = isXmlToJson ? 'Input (XML)' : 'Input (JSON)';
    this.outputTitleEl.textContent = isXmlToJson ? 'Output (JSON)' : 'Output (XML)';
    this.inputEl.placeholder = isXmlToJson
      ? 'Paste XML input here...'
      : 'Paste JSON input here...';
    this.outputEl.placeholder = isXmlToJson
      ? 'Converted JSON output appears here...'
      : 'Converted XML output appears here...';
  }

  private setError(msg: string | null): void {
    if (!msg) {
      this.errorEl.textContent = '';
      this.errorEl.style.display = 'none';
    } else {
      this.errorEl.textContent = msg;
      this.errorEl.style.display = 'block';
    }
  }

  private updateOutputMeta(): void {
    const val = this.outputEl.value;
    const lines = val ? val.split('\n').length : 0;
    this.metaEl.textContent = val ? `${lines} lines · ${val.length} chars` : 'Ready';
  }

  private runConvert(): void {
    const raw = this.inputEl.value;
    if (!raw.trim()) {
      this.setError(null);
      this.outputEl.value = '';
      this.updateOutputMeta();
      return;
    }

    try {
      this.outputEl.value =
        this.direction === 'xml-to-json'
          ? xmlToJson(raw, { pretty: this.pretty })
          : jsonToXml(raw, { pretty: this.pretty });
      this.setError(null);
    } catch (err) {
      this.setError(
        err instanceof Error
          ? err.message
          : this.direction === 'xml-to-json'
            ? 'Invalid XML input.'
            : 'Invalid JSON input.'
      );
    }
    this.updateOutputMeta();
  }

  private formatInput(): void {
    const raw = this.inputEl.value;
    if (!raw.trim()) return;
    try {
      this.inputEl.value =
        this.direction === 'xml-to-json'
          ? formatXmlPayload(raw, this.pretty)
          : formatJsonPayload(raw, this.pretty);
      this.setError(null);
      if (this.autoConvert) this.runConvert();
    } catch (err) {
      this.setError(err instanceof Error ? err.message : 'Unable to format input.');
    }
  }

  private swapOutputToInput(): void {
    const nextDir: ConverterDirection =
      this.direction === 'xml-to-json' ? 'json-to-xml' : 'xml-to-json';
    const currentOut = this.outputEl.value;
    if (currentOut.trim()) {
      this.inputEl.value = currentOut;
    }
    this.setDirection(nextDir);
  }

  private buildShell(): void {
    const closeBtn = el(
      'button',
      { type: 'button', className: 'ih-modal-close-btn', title: 'Close (Esc)', 'aria-label': 'Close' },
      createSvgIcon('close', 16)
    );
    closeBtn.addEventListener('click', () => this.close());

    this.xmlToJsonBtn = el('button', {
      id: 'ih-conv-dir-xml-json',
      type: 'button',
      className: 'ih-conv-seg-btn',
      textContent: 'XML → JSON',
    }) as HTMLButtonElement;
    this.xmlToJsonBtn.addEventListener('click', () => this.setDirection('xml-to-json'));

    this.jsonToXmlBtn = el('button', {
      id: 'ih-conv-dir-json-xml',
      type: 'button',
      className: 'ih-conv-seg-btn',
      textContent: 'JSON → XML',
    }) as HTMLButtonElement;
    this.jsonToXmlBtn.addEventListener('click', () => this.setDirection('json-to-xml'));

    this.timeBtn = el('button', {
      id: 'ih-conv-dir-time',
      type: 'button',
      className: 'ih-conv-seg-btn',
      textContent: 'UTC / Unix Time',
    }) as HTMLButtonElement;
    this.timeBtn.addEventListener('click', () => this.setDirection('time'));

    const convertBtn = el('button', {
      id: 'ih-conv-run-btn',
      type: 'button',
      className: 'ih-modal-btn ih-modal-btn-primary',
      textContent: 'Convert',
      title: 'Convert Input to Output (Ctrl/Cmd + Enter)',
    });
    convertBtn.addEventListener('click', () => this.runConvert());

    this.swapBtn = el('button', {
      id: 'ih-conv-swap-btn',
      type: 'button',
      className: 'ih-modal-btn',
      textContent: '⇄ Swap Output → Input',
      title: 'Use Output as Input and reverse direction',
    }) as HTMLButtonElement;
    this.swapBtn.addEventListener('click', () => this.swapOutputToInput());

    this.prettyBtn = el('button', {
      id: 'ih-conv-pretty-btn',
      type: 'button',
      className: 'ih-modal-btn',
      textContent: 'Format: Pretty',
      title: 'Toggle Pretty vs Minified output',
    }) as HTMLButtonElement;
    this.prettyBtn.addEventListener('click', () => {
      this.pretty = !this.pretty;
      this.prettyBtn.textContent = this.pretty ? 'Format: Pretty' : 'Format: Minified';
      if (this.inputEl.value.trim()) this.runConvert();
    });

    const autoCb = el('input', { type: 'checkbox', id: 'ih-conv-auto' }) as HTMLInputElement;
    autoCb.checked = this.autoConvert;
    autoCb.addEventListener('change', () => {
      this.autoConvert = autoCb.checked;
      if (this.autoConvert && this.inputEl.value.trim()) this.runConvert();
    });

    this.convertActionsGroup = el(
      'div',
      { className: 'ih-modal-nav-group' },
      convertBtn,
      this.swapBtn,
      this.prettyBtn,
      el('label', { style: 'display:inline-flex;align-items:center;gap:4px;font-size:12px;cursor:pointer;' }, autoCb, el('span', { textContent: 'Auto' }))
    );

    const topbar = el(
      'div',
      { className: 'ih-conv-topbar' },
      el(
        'div',
        { className: 'ih-conv-seg', role: 'group', 'aria-label': 'Conversion Mode' },
        this.xmlToJsonBtn,
        this.jsonToXmlBtn,
        this.timeBtn
      ),
      this.convertActionsGroup
    );

    // Left Input Pane
    this.inputTitleEl = el('span', { className: 'ih-conv-pane-title', textContent: 'Input (XML)' });
    const formatInputBtn = el('button', { type: 'button', className: 'ih-modal-btn', textContent: 'Format Input' });
    formatInputBtn.addEventListener('click', () => this.formatInput());

    const sampleBtn = el('button', { type: 'button', className: 'ih-modal-btn', textContent: 'Sample' });
    sampleBtn.addEventListener('click', () => {
      this.inputEl.value = this.direction === 'xml-to-json' ? SAMPLE_XML : SAMPLE_JSON;
      this.runConvert();
    });

    const clearBtn = el('button', { type: 'button', className: 'ih-modal-btn', textContent: 'Clear' });
    clearBtn.addEventListener('click', () => {
      this.inputEl.value = '';
      this.outputEl.value = '';
      this.setError(null);
      this.updateOutputMeta();
    });

    this.errorEl = el('div', { id: 'ih-conv-error', className: 'ih-conv-err', role: 'alert' });
    this.errorEl.style.display = 'none';

    this.inputEl = el('textarea', {
      id: 'ih-conv-input',
      className: 'ih-conv-textarea',
      spellcheck: 'false',
    }) as HTMLTextAreaElement;
    this.inputEl.addEventListener('input', () => {
      if (this.autoConvert) this.runConvert();
    });
    this.inputEl.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        this.runConvert();
      }
    });

    const inputPane = el(
      'section',
      { className: 'ih-conv-pane', 'aria-label': 'Input Editor' },
      el(
        'div',
        { className: 'ih-conv-pane-bar' },
        this.inputTitleEl,
        el('div', { className: 'ih-conv-pane-actions' }, formatInputBtn, sampleBtn, clearBtn)
      ),
      this.errorEl,
      this.inputEl
    );

    // Right Output Pane
    this.outputTitleEl = el('span', { className: 'ih-conv-pane-title', textContent: 'Output (JSON)' });
    this.metaEl = el('span', { style: 'font-size:11px;color:var(--ih-m-muted);margin-right:4px;', textContent: 'Ready' });

    const copyBtn = el('button', { id: 'ih-conv-copy-btn', type: 'button', className: 'ih-modal-btn', textContent: 'Copy' });
    copyBtn.addEventListener('click', () => {
      if (!this.outputEl.value) return;
      navigator.clipboard?.writeText(this.outputEl.value).catch(() => {});
      copyBtn.textContent = 'Copied';
      window.setTimeout(() => {
        copyBtn.textContent = 'Copy';
      }, 1200);
    });

    const downloadBtn = el('button', { id: 'ih-conv-download-btn', type: 'button', className: 'ih-modal-btn', textContent: 'Download' });
    downloadBtn.addEventListener('click', () => {
      if (!this.outputEl.value) return;
      const ext = this.direction === 'xml-to-json' ? 'json' : 'xml';
      downloadTextFile(this.outputEl.value, ext, `converted-${Date.now()}`);
    });

    this.outputEl = el('textarea', {
      id: 'ih-conv-output',
      className: 'ih-conv-textarea',
      readonly: true,
      spellcheck: 'false',
    }) as HTMLTextAreaElement;

    const outputPane = el(
      'section',
      { className: 'ih-conv-pane', 'aria-label': 'Output Viewer' },
      el(
        'div',
        { className: 'ih-conv-pane-bar' },
        this.outputTitleEl,
        el('div', { className: 'ih-conv-pane-actions' }, this.metaEl, copyBtn, downloadBtn)
      ),
      this.outputEl
    );

    this.splitContainer = el('div', { className: 'ih-conv-split' }, inputPane, outputPane);

    // 3rd Mode: UTC / Local Clock & Unix <-> ISO Timestamp Converter (Dark-CPI parity)
    const timeTextInput = el('input', {
      id: 'ih-conv-time-input',
      type: 'text',
      className: 'ih-logs-input',
      placeholder: 'Enter Unix (sec/ms) or ISO-8601 timestamp (e.g. 1764920000000 or 2026-12-05T12:00:00Z)...',
      style: 'flex:1;',
    }) as HTMLInputElement;
    const timePickerInput = el('input', {
      id: 'ih-conv-time-picker',
      type: 'datetime-local',
      className: 'ih-logs-input',
    }) as HTMLInputElement;
    const timeResultEl = el('div', { style: 'display:flex; flex-direction:column; gap:6px; margin-top:10px;' });

    const renderTimeResult = (raw: string) => {
      timeResultEl.replaceChildren();
      const parsed = convertTimestampInput(raw);
      if (!parsed) {
        if (raw.trim()) {
          timeResultEl.appendChild(
            el('div', { className: 'ih-conv-err', textContent: 'Invalid timestamp or ISO date string.' })
          );
        }
        return;
      }
      const addCopyRow = (label: string, value: string, id: string) => {
        const btn = el('button', { id, type: 'button', className: 'ih-modal-btn', textContent: 'Copy' });
        btn.addEventListener('click', () => {
          navigator.clipboard?.writeText(value).catch(() => {});
          btn.textContent = 'Copied';
          window.setTimeout(() => (btn.textContent = 'Copy'), 1200);
        });
        timeResultEl.appendChild(
          el(
            'div',
            {
              style:
                'display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 10px;border:1px solid var(--ih-m-border);border-radius:6px;background:var(--ih-m-bg);',
            },
            el('div', { style: 'font-family:monospace;font-size:12.5px;', textContent: `${label}: ${value}` }),
            btn
          )
        );
      };
      addCopyRow('ISO (UTC)', parsed.isoUtc, 'ih-conv-time-iso-btn');
      addCopyRow('Unix (ms)', String(parsed.unixMs), 'ih-conv-time-ms-btn');
      addCopyRow('Unix (sec)', String(parsed.unixSec), 'ih-conv-time-sec-btn');
      addCopyRow('Local', parsed.localFormatted, 'ih-conv-time-local-btn');
    };

    timeTextInput.addEventListener('input', () => renderTimeResult(timeTextInput.value));
    timePickerInput.addEventListener('change', () => {
      if (timePickerInput.value) {
        const utcIso = `${timePickerInput.value}:00Z`;
        timeTextInput.value = utcIso;
        renderTimeResult(utcIso);
      }
    });

    const copyNowIsoBtn = el('button', { type: 'button', className: 'ih-modal-btn', textContent: 'Copy Current ISO (UTC)' });
    copyNowIsoBtn.addEventListener('click', () => {
      navigator.clipboard?.writeText(new Date().toISOString()).catch(() => {});
    });
    const copyNowUnixBtn = el('button', { type: 'button', className: 'ih-modal-btn', textContent: 'Copy Current Unix (sec)' });
    copyNowUnixBtn.addEventListener('click', () => {
      navigator.clipboard?.writeText(String(Math.floor(Date.now() / 1000))).catch(() => {});
    });

    this.timePanel = el(
      'div',
      { id: 'ih-conv-time-panel', className: 'ih-modal-body', style: 'display:none; background: var(--ih-m-bg-alt);' },
      el(
        'div',
        {
          style:
            'padding:12px;border:1px solid var(--ih-m-border);border-radius:6px;background:var(--ih-m-bg);margin-bottom:12px;',
        },
        el('div', { style: 'font-weight:700;margin-bottom:6px;', textContent: 'Current Time' }),
        el('div', { id: 'ih-conv-live-utc', style: 'font-family:monospace;font-size:12.5px;margin-bottom:4px;', textContent: 'UTC: ...' }),
        el('div', { id: 'ih-conv-live-local', style: 'font-family:monospace;font-size:12.5px;margin-bottom:8px;color:var(--ih-m-muted);', textContent: 'Local: ...' }),
        el('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;' }, copyNowIsoBtn, copyNowUnixBtn)
      ),
      el(
        'div',
        {
          style: 'padding:12px;border:1px solid var(--ih-m-border);border-radius:6px;background:var(--ih-m-bg);',
        },
        el('div', { style: 'font-weight:700;margin-bottom:6px;', textContent: 'UTC / Unix ↔ ISO Timestamp Converter' }),
        el('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;align-items:center;' }, timeTextInput, timePickerInput),
        timeResultEl
      )
    );

    const dialog = el(
      'div',
      {
        className: 'ih-modal-dialog',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': 'XML <-> JSON & Time Converter',
      },
      el(
        'div',
        { className: 'ih-modal-header' },
        el(
          'div',
          { className: 'ih-modal-title-area' },
          createSvgIcon('codeArrows', 16),
          el('span', { className: 'ih-modal-title', textContent: 'XML ↔ JSON & Time Converter' })
        ),
        closeBtn
      ),
      topbar,
      this.splitContainer,
      this.timePanel
    );

    const backdrop = el('div', { className: 'ih-modal-backdrop' }, dialog);
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) this.close();
    });

    this.shadow.appendChild(backdrop);
    this.syncDirectionUi();
    if (this.direction === 'time') this.startClockTimer();
    window.setTimeout(() => this.inputEl.focus(), 10);
  }

  public close(): void {
    this.stopClockTimer();
    this.lifecycle.abort();
    this.hostEl.remove();
    if (ConverterModal.activeInstance === this) {
      ConverterModal.activeInstance = null;
    }
  }
}
