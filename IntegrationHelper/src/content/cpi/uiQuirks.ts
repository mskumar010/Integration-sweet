/**
 * SAP Integration Suite UI Quirks Registry & Runners.
 * Centralizes non-invasive fixes for SAP Integration Suite UI issues
 * (e.g. minimized bottom Properties pane in iFlow editor).
 * New quirks can be appended to UI_QUIRKS without modifying drawer plumbing.
 */

import { storageGet, storageSet } from '../../platform/chromeAdapter';
import type { TenantContext } from './tenant';

export const QUIRK_AUTO_PROPERTIES_KEY = 'ih_quirk_auto_expand_properties';
export const QUIRK_PROPERTIES_HEIGHT_KEY = 'ih_quirk_properties_height_pct';
export const QUIRK_AUTO_COLLAPSE_NAV_KEY = 'ih_quirk_auto_collapse_sap_nav';

export interface UiQuirkDefinition {
  id: string;
  title: string;
  description: string;
  autoStorageKey?: string;
  isApplicable: (ctx: TenantContext) => boolean;
  apply: () => Promise<void>;
}

export async function triggerExpandPropertiesPane(heightPercent?: number): Promise<void> {
  let pct = heightPercent;
  if (pct === undefined) {
    const prefs = await storageGet<Record<string, unknown>>('local', [QUIRK_PROPERTIES_HEIGHT_KEY]);
    pct = Number(prefs[QUIRK_PROPERTIES_HEIGHT_KEY]) || 38;
  }
  document.dispatchEvent(
    new CustomEvent('ih:expand-properties-pane', {
      detail: { heightPercent: Math.max(15, Math.min(75, pct)) },
    })
  );
}

export async function triggerCollapseSapNav(): Promise<void> {
  document.dispatchEvent(new CustomEvent('ih:collapse-sap-nav'));
}

export const UI_QUIRKS: readonly UiQuirkDefinition[] = [
  {
    id: 'expand-properties-pane',
    title: 'Expand iFlow Properties Pane',
    description:
      'Restores and sizes the bottom SAP iFlow Properties panel when Integration Suite opens it minimized by default.',
    autoStorageKey: QUIRK_AUTO_PROPERTIES_KEY,
    isApplicable: (ctx) => ctx.activeArtifactType === 'IFlow' && Boolean(ctx.activeArtifactId),
    apply: () => triggerExpandPropertiesPane(),
  },
  {
    id: 'collapse-sap-nav',
    title: 'Auto-Collapse SAP Left Navigation',
    description:
      'Collapses SAP Integration Suite left navigation rail (Dark-CPI autoClose parity) to maximize canvas width.',
    autoStorageKey: QUIRK_AUTO_COLLAPSE_NAV_KEY,
    isApplicable: () => true,
    apply: () => triggerCollapseSapNav(),
  },
];

export async function runAutoUiQuirks(ctx: TenantContext): Promise<void> {
  const autoKeys = UI_QUIRKS.map((q) => q.autoStorageKey).filter(
    (k): k is string => typeof k === 'string'
  );
  if (autoKeys.length === 0) return;

  const prefs = await storageGet<Record<string, unknown>>('local', autoKeys);
  for (const quirk of UI_QUIRKS) {
    if (quirk.autoStorageKey && prefs[quirk.autoStorageKey] === true && quirk.isApplicable(ctx)) {
      await quirk.apply();
    }
  }
}

export async function setUiQuirkAutoEnabled(storageKey: string, enabled: boolean): Promise<void> {
  await storageSet('local', { [storageKey]: enabled });
}
