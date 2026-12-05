/**
 * On-demand module loader for TypeScript / Vitest environments.
 * Swapped cleanly to lazyChunksBundle.ts during Chrome MV3 production build.
 */

export function loadTraceModalModule() {
  return import('../content/ui/traceModal');
}

export function loadMessageLogsModalModule() {
  return import('../content/ui/messageLogsModal');
}

export function loadKeystoreViewModule() {
  return import('../content/ui/keystoreView');
}

export function loadXmlToXsdModule() {
  return import('../common/xmlToXsd');
}

export function loadCommandPaletteModule() {
  return import('../content/ui/commandPalette');
}

export function loadSnippetsModalModule() {
  return import('../content/ui/snippetsModal');
}

export function loadDataStoresModalModule() {
  return import('../content/ui/dataStoresModal');
}

export function loadDeepSearchModalModule() {
  return import('../content/ui/deepSearchModal');
}

export function loadCredentialsModalModule() {
  return import('../content/ui/credentialsModal');
}

export function loadConverterModalModule() {
  return import('../content/ui/converterModal');
}
