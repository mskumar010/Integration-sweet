// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  paletteRecordPick,
  paletteSearch,
  paletteUsageBoost,
  type PaletteSearchItem,
} from '../src/common/paletteSearch';
import {
  createSnippetRecord,
  extractSnippetSteps,
  GALILEI_CLIPBOARD_KEY,
  parseSnippetImport,
  pruneSnippetClipboard,
  snippetExportText,
  type GalileiClipboardContent,
} from '../src/common/snippetClipboard';
import { initPageBridge } from '../src/content/pageBridge';
import { CommandPalette } from '../src/content/ui/commandPalette';
import { SnippetsModal } from '../src/content/ui/snippetsModal';

describe('Command Palette & Snippets (Stage 3 Parity)', () => {
  beforeEach(() => {
    const syncStore: Record<string, unknown> = {};
    const localStore: Record<string, unknown> = {};
    vi.stubGlobal('chrome', {
      runtime: { id: 'ext-test', lastError: null },
      storage: {
        sync: {
          get: vi.fn((_k, cb) => cb?.(syncStore)),
          set: vi.fn((items, cb) => {
            Object.assign(syncStore, items);
            cb?.();
          }),
        },
        local: {
          get: vi.fn((_k, cb) => cb?.(localStore)),
          set: vi.fn((items, cb) => {
            Object.assign(localStore, items);
            cb?.();
          }),
        },
        onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            d: {
              results: [
                {
                  TechnicalName: 'Order_Pkg',
                  DisplayName: 'Order Integration Package',
                  Artifacts: {
                    results: [
                      { Name: 'Order_Inbound_Flow', DisplayName: 'Order Inbound Flow', Type: 'IFlow' },
                    ],
                  },
                },
              ],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
    );
  });

  afterEach(() => {
    CommandPalette.closeModal();
    SnippetsModal.close();
    localStorage.clear();
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('ranks palette items by token prefix, word boundary, and usage boost', () => {
    const items: PaletteSearchItem[] = [
      { key: 'a', label: 'My Flow Security Notes', id: 'notes' },
      { key: 'b', label: 'Security Material', id: 'secmat' },
      { key: 'c', label: 'Hidden Indexed Flow', id: 'order_flow', hideWithoutQuery: true },
    ];

    const emptyQuery = paletteSearch(items, '');
    expect(emptyQuery.map((i) => i.key)).toEqual(['a', 'b']);

    const secResults = paletteSearch(items, 'sec mat');
    expect(secResults[0]?.key).toBe('b');

    let usage = paletteRecordPick({}, 'a');
    usage = paletteRecordPick(usage, 'a');
    expect(paletteUsageBoost(usage, 'a')).toBeGreaterThan(10);
  });

  it('prunes extraneous Galilei diagram objects and extracts step summaries', () => {
    const raw: GalileiClipboardContent = {
      copyObjectIds: ['step_1'],
      copySymbolIds: ['sym_1'],
      objectIdMap: { step_1: 'step_1', unrelated_step: 'unrelated_step' },
      objectContainerMap: {
        timer_evt: 'step_1',
        step_1: 'proc_1',
        sym_1: 'diag_1',
        proc_1: 'model_1',
        unrelated_step: 'proc_1',
      },
      diagramContent: JSON.stringify({
        contents: {
          step_1: {
            name: 'Log Payload',
            classDefinition: 'com.sap.CallActivity',
            activities: { step_1: {}, unrelated_step: {} },
          },
          timer_evt: { name: 'Def' },
          sym_1: { type: 'Shape' },
          proc_1: { activities: { step_1: {}, unrelated_step: {} } },
          model_1: { id: 'model_1' },
          unrelated_step: { name: 'Secret Endpoint', classDefinition: 'com.sap.CallActivity' },
        },
      }),
    };

    const pruned = pruneSnippetClipboard(raw);
    const parsedDiagram = JSON.parse(pruned.diagramContent as string);
    expect(parsedDiagram.contents.step_1).toBeDefined();
    expect(parsedDiagram.contents.timer_evt).toBeDefined();
    expect(parsedDiagram.contents.proc_1).toBeDefined();
    expect(parsedDiagram.contents.unrelated_step).toBeUndefined();
    expect(parsedDiagram.contents.proc_1.activities.unrelated_step).toBeUndefined();

    const steps = extractSnippetSteps(pruned);
    expect(steps).toEqual([{ id: 'step_1', name: 'Log Payload', type: 'CallActivity', isStart: false }]);

    const record = createSnippetRecord(raw, 'My Log Snippet');
    const jsonText = snippetExportText(record);
    const reimported = parseSnippetImport(jsonText);
    expect(reimported.name).toBe('My Log Snippet');
  });

  it('opens CommandPalette Shadow DOM modal and executes search picks', async () => {
    const navigateInApp = vi.fn();
    CommandPalette.openModal({ navigateInApp, theme: 'light' });
    await new Promise((r) => setTimeout(r, 30));

    const host = document.getElementById('ih-command-palette-host');
    expect(host).not.toBeNull();
    expect(host!.shadowRoot!.textContent).toContain('Indexed 1 artifacts in 1 packages');

    const input = host!.shadowRoot!.querySelector('input[type="search"]') as HTMLInputElement;
    input.value = 'Order Inbound';
    input.dispatchEvent(new Event('input'));
    expect(host!.shadowRoot!.textContent).toContain('Order Inbound Flow');

    CommandPalette.closeModal();
    expect(document.getElementById('ih-command-palette-host')).toBeNull();
  });

  it('resets CopyPasteManager._clipboardContent via hardened pageBridge on snippet load', async () => {
    const manager = { _clipboardContent: { stale: true } as unknown };
    (window as unknown as { sap: unknown }).sap = {
      galilei: { ui: { editor: { util: { copyPaste: { CopyPasteManager: manager } } } } },
    };
    initPageBridge();

    // Establish nonce handshake
    window.postMessage(
      { source: 'integration-helper-content', nonce: 'snip-nonce', action: 'ping' },
      '*'
    );
    await new Promise((r) => setTimeout(r, 20));

    window.postMessage(
      {
        source: 'integration-helper-content',
        nonce: 'snip-nonce',
        action: 'reset-galilei-clipboard',
      },
      '*'
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(manager._clipboardContent).toBeUndefined();

    // Open SnippetsModal and save current clipboard
    localStorage.setItem(
      GALILEI_CLIPBOARD_KEY,
      JSON.stringify({
        copyObjectIds: ['s1'],
        diagramContent: JSON.stringify({ contents: { s1: { name: 'Groovy Step' } } }),
      })
    );
    SnippetsModal.open({
      onResetGalileiClipboard: () => {
        manager._clipboardContent = undefined;
      },
    });
    await new Promise((r) => setTimeout(r, 20));
    const host = document.getElementById('ih-snippets-modal-host');
    expect(host).not.toBeNull();
    expect(host!.shadowRoot!.textContent).toContain('Save Copied Steps');
  });
});
