/**
 * XML to XSD Converter Plugin (CPI Helper compatible).
 * Uses pure TS generateXsdFromXml (no innerHTML), supports Russian Doll / Venetian Blind,
 * type inference, Copy/Download, and direct iFlow Edit-mode resource upload.
 */

import type { XsdDesign } from '../../common/xmlToXsd';
import {
  listIflowResources,
  resolveIflowEntityId,
  uploadIflowResource,
} from '../../content/cpi/workspace';
import { clearAndAppend, downloadTextFile, el } from '../../content/ui/dom';
import { loadXmlToXsdModule } from '../../platform/lazyChunks';
import type { CpiHelperCompatiblePlugin, PluginHelperContext } from '../types';

const RESOURCE_LIST_QUERY =
  'attributeKey=default&fileExtensions=xsd,zip&readLocations=xsd&helpServiceName=resourceLookupService';

function normalizeXsdFileName(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error('Enter a file name.');
  const withExt = trimmed.toLowerCase().endsWith('.xsd') ? trimmed : `${trimmed}.xsd`;
  const baseName = withExt.slice(0, -4);
  if (!/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(baseName) || baseName.includes('..')) {
    throw new Error(
      'File name must start with a letter or underscore and contain only letters, numbers, dot, dash, underscore.'
    );
  }
  return withExt;
}

async function uploadXsdToIflow(
  helper: PluginHelperContext,
  flowId: string,
  fileName: string,
  xsd: string
): Promise<string> {
  const entityId = await resolveIflowEntityId(helper.currentPackageId, flowId, helper.urlExtension);
  const existing = await listIflowResources(entityId, RESOURCE_LIST_QUERY, helper.urlExtension);
  const refPath = `/xsd/${fileName}`.toLowerCase();
  if (existing.some((r) => String(r.persistenceValue || '').toLowerCase() === refPath)) {
    throw new Error(`Schema '${fileName}' already exists in this iFlow.`);
  }

  return uploadIflowResource(entityId, {
    fileName,
    content: xsd,
    mimeType: 'text/xml',
    contentType: 'application/x.generic.xsd',
    resourceType: 'xsd',
    writeLocation: 'xsd',
    fileExtensions: 'xsd,zip',
    urlExtension: helper.urlExtension,
  });
}

function buildXmlToXsdDialog(helper: PluginHelperContext): HTMLElement {
  const designSelect = el(
    'select',
    { className: 'ih-select' },
    el('option', { value: 'russian-doll', textContent: 'Russian doll (nested, one global element)' }),
    el('option', { value: 'venetian-blind', textContent: 'Venetian blind (named complex types)' })
  ) as HTMLSelectElement;

  const inferCheckbox = el('input', { type: 'checkbox' }) as HTMLInputElement;
  inferCheckbox.checked = true;

  const optionalCheckbox = el('input', { type: 'checkbox' }) as HTMLInputElement;
  optionalCheckbox.checked = true;

  const xmlInput = el('textarea', {
    className: 'ih-input',
    rows: '11',
    placeholder: 'Paste sample XML payload here...',
    style: 'font-family: monospace; resize: vertical;',
  }) as HTMLTextAreaElement;

  const xsdOutput = el('textarea', {
    className: 'ih-input',
    rows: '11',
    readonly: true,
    style: 'font-family: monospace; resize: vertical;',
  }) as HTMLTextAreaElement;

  const fileNameInput = el('input', {
    className: 'ih-input',
    type: 'text',
    value: 'schema.xsd',
  }) as HTMLInputElement;

  const filePicker = el('input', {
    type: 'file',
    accept: '.xml,text/xml,application/xml',
    style: 'display:none;',
  }) as HTMLInputElement;

  const statusBox = el('div', { style: 'font-size: 12px; min-height: 18px; margin: 6px 0;' });

  const copyBtn = el('button', { type: 'button', className: 'ih-btn-secondary', disabled: true, textContent: 'Copy XSD' }) as HTMLButtonElement;
  const downloadBtn = el('button', { type: 'button', className: 'ih-btn-secondary', disabled: true, textContent: 'Download XSD' }) as HTMLButtonElement;
  const loadBtn = el('button', { type: 'button', className: 'ih-btn-secondary', textContent: 'Load XML File' }) as HTMLButtonElement;
  const flowId = helper.currentIflowId || (!helper.currentArtifactType || helper.currentArtifactType === 'IFlow' ? helper.currentArtifactId : null);
  const uploadBtn = el('button', {
    type: 'button',
    className: 'ih-btn-primary',
    disabled: true,
    textContent: 'Add to iFlow',
    style: flowId ? undefined : 'display:none;',
  }) as HTMLButtonElement;

  let currentXsd = '';
  let rootName = 'schema';

  const recompute = async () => {
    const raw = xmlInput.value.trim();
    if (!raw) {
      currentXsd = '';
      xsdOutput.value = '';
      statusBox.textContent = '';
      copyBtn.disabled = true;
      downloadBtn.disabled = true;
      uploadBtn.disabled = true;
      return;
    }

    try {
      const { generateXsdFromXml } = await loadXmlToXsdModule();
      const res = generateXsdFromXml(raw, {
        design: designSelect.value as XsdDesign,
        inferTypes: inferCheckbox.checked,
        allOptional: optionalCheckbox.checked,
      });
      currentXsd = res.xsd;
      rootName = res.rootName || 'schema';
      xsdOutput.value = res.xsd;
      if (fileNameInput.value === 'schema.xsd' || fileNameInput.value.trim() === '') {
        fileNameInput.value = `${rootName}.xsd`;
      }
      copyBtn.disabled = false;
      downloadBtn.disabled = false;
      uploadBtn.disabled = !flowId;
      clearAndAppend(
        statusBox,
        res.warnings.length > 0
          ? el('div', { style: 'color: var(--ih-warning);', textContent: res.warnings.join(' | ') })
          : el('div', { style: 'color: var(--ih-success);', textContent: `Generated XSD for <${res.rootName}>` })
      );
    } catch (err) {
      currentXsd = '';
      xsdOutput.value = '';
      copyBtn.disabled = true;
      downloadBtn.disabled = true;
      uploadBtn.disabled = true;
      clearAndAppend(
        statusBox,
        el('div', {
          style: 'color: var(--ih-error);',
          textContent: err instanceof Error ? err.message : 'Invalid XML input.',
        })
      );
    }
  };

  xmlInput.addEventListener('input', () => void recompute());
  designSelect.addEventListener('change', () => void recompute());
  inferCheckbox.addEventListener('change', () => void recompute());
  optionalCheckbox.addEventListener('change', () => void recompute());

  loadBtn.addEventListener('click', () => filePicker.click());
  filePicker.addEventListener('change', async () => {
    const file = filePicker.files?.[0];
    if (!file) return;
    xmlInput.value = await file.text();
    void recompute();
  });

  copyBtn.addEventListener('click', () => {
    if (!currentXsd) return;
    navigator.clipboard?.writeText(currentXsd).catch(() => {});
    helper.functions.toast('XSD copied to clipboard.', 'XML to XSD', 'success');
  });

  downloadBtn.addEventListener('click', () => {
    if (!currentXsd) return;
    downloadTextFile(currentXsd, 'xml', fileNameInput.value.replace(/\.xsd$/i, '') || rootName);
  });

  uploadBtn.addEventListener('click', async () => {
    if (!currentXsd || !flowId) return;
    uploadBtn.disabled = true;
    try {
      const fileName = normalizeXsdFileName(fileNameInput.value);
      const ref = await uploadXsdToIflow(helper, flowId, fileName, currentXsd);
      clearAndAppend(
        statusBox,
        el('div', { style: 'color: var(--ih-success);', textContent: `Added to iFlow: ${ref}` })
      );
      helper.functions.toast(`Uploaded ${ref} to ${flowId}`, 'XML to XSD', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to upload XSD.';
      clearAndAppend(statusBox, el('div', { style: 'color: var(--ih-error);', textContent: msg }));
      helper.functions.toast(msg, 'Upload Error', 'error');
    } finally {
      uploadBtn.disabled = false;
    }
  });

  return el(
    'div',
    { style: 'display:flex; flex-direction:column; gap:10px;' },
    el('label', { className: 'ih-field-label' }, el('span', { textContent: 'Schema Design' }), designSelect),
    el('label', { className: 'ih-toggle-row' }, el('span', { textContent: 'Infer types from values' }), inferCheckbox),
    el('label', { className: 'ih-toggle-row' }, el('span', { textContent: 'All elements optional (minOccurs="0")' }), optionalCheckbox),
    el(
      'div',
      { style: 'display:grid; grid-template-columns: 1fr 1fr; gap: 10px;' },
      el('label', { className: 'ih-field-label' }, el('span', { textContent: 'Sample XML' }), xmlInput),
      el('label', { className: 'ih-field-label' }, el('span', { textContent: 'Generated XSD' }), xsdOutput)
    ),
    el('label', { className: 'ih-field-label' }, el('span', { textContent: 'Schema File Name' }), fileNameInput),
    statusBox,
    filePicker,
    el(
      'div',
      { style: 'display:flex; flex-wrap:wrap; gap:8px;' },
      loadBtn,
      copyBtn,
      downloadBtn,
      uploadBtn
    ),
    el('p', {
      style: 'margin:0; font-size:11px; color: var(--ih-text-muted);',
      textContent: 'Note: Add to iFlow requires the Integration Flow editor to be in Edit mode.',
    })
  );
}

export const xmlToXsdPlugin: CpiHelperCompatiblePlugin = {
  metadataVersion: '1.0.0',
  id: 'xmlToXsd',
  name: 'XML to XSD Converter',
  version: '1.0.0',
  author: 'Integration Sweet / CPI Helper',
  description: 'Generates XSD schemas from sample XML and uploads them directly into iFlow resources.',
  defaultActive: true,
  settings: {},
  toolbarButton: {
    title: 'XML to XSD',
    globalToolbar: true,
    condition: () => true,
    onClick(helper) {
      helper.functions.popup(buildXmlToXsdDialog(helper), 'XML to XSD Converter', { fullscreen: false });
    },
  },
};
