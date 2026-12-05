/**
 * Bundle-only Chrome MV3 lazy chunk loader (swapped in via vite.config.ts).
 * Contains zero static references to heavy modals/parsers so esbuild keeps content/index.js small.
 */

import { getExtensionUrl } from './chromeAdapter';

function importChunk<T>(chunkFile: string): Promise<T> {
  const url = getExtensionUrl(`content/chunks/${chunkFile}`);
  if (!url) {
    return Promise.reject(new Error(`Extension URL unavailable for chunk ${chunkFile}`));
  }
  return import(/* @vite-ignore */ url) as Promise<T>;
}

export function loadTraceModalModule() {
  return importChunk<typeof import('../content/ui/traceModal')>('traceModal.js');
}

export function loadMessageLogsModalModule() {
  return importChunk<typeof import('../content/ui/messageLogsModal')>('messageLogsModal.js');
}

export function loadKeystoreViewModule() {
  return importChunk<typeof import('../content/ui/keystoreView')>('keystoreView.js');
}

export function loadXmlToXsdModule() {
  return importChunk<typeof import('../common/xmlToXsd')>('xmlToXsd.js');
}

export function loadCommandPaletteModule() {
  return importChunk<typeof import('../content/ui/commandPalette')>('commandPalette.js');
}

export function loadSnippetsModalModule() {
  return importChunk<typeof import('../content/ui/snippetsModal')>('snippetsModal.js');
}

export function loadDataStoresModalModule() {
  return importChunk<typeof import('../content/ui/dataStoresModal')>('dataStoresModal.js');
}

export function loadDeepSearchModalModule() {
  return importChunk<typeof import('../content/ui/deepSearchModal')>('deepSearchModal.js');
}

export function loadCredentialsModalModule() {
  return importChunk<typeof import('../content/ui/credentialsModal')>('credentialsModal.js');
}

export function loadConverterModalModule() {
  return importChunk<typeof import('../content/ui/converterModal')>('converterModal.js');
}
