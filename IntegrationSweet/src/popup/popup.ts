/**
 * Integration Sweet Action Popup Script (MV3).
 * Clean, clutter-free launcher: displays active tenant context & toggles the on-page Shadow DOM drawer.
 */

import { detectCpiArtifact, isCpiInjectedUrl } from '../common/urlMatcher';
import { detectEnvironmentTier } from '../content/cpi/tenant';
import {
  getManifestVersion,
  queryActiveTab,
  sendMessageToTab,
} from '../platform/chromeAdapter';

export async function initPopup(): Promise<void> {
  const versionEl = document.getElementById('popup-version');
  const hostEl = document.getElementById('tenant-host');
  const tierEl = document.getElementById('tenant-tier');
  const flowEl = document.getElementById('active-flow');
  const statusEl = document.getElementById('popup-status');
  const hintEl = document.getElementById('popup-hint');
  const toggleBtn = document.getElementById('btn-toggle-drawer') as HTMLButtonElement | null;

  const manifestVersion = getManifestVersion();
  if (versionEl) versionEl.textContent = `v${manifestVersion}`;

  const activeTab = await queryActiveTab();
  if (!activeTab?.url || activeTab.id === undefined) {
    if (hostEl) hostEl.textContent = 'No active tab';
    if (statusEl) statusEl.textContent = 'INACTIVE';
    if (toggleBtn) toggleBtn.disabled = true;
    return;
  }

  const tabUrl = activeTab.url;
  const isCpi = isCpiInjectedUrl(tabUrl);
  if (!isCpi) {
    if (hostEl) hostEl.textContent = 'Not an SAP CPI page';
    if (tierEl) {
      tierEl.textContent = 'N/A';
      tierEl.className = 'tier-pill';
    }
    if (flowEl) flowEl.textContent = '-';
    if (statusEl) statusEl.textContent = 'INACTIVE';
    if (hintEl) {
      hintEl.textContent = 'Navigate to an SAP Cloud Integration / Integration Suite tab to enable the drawer.';
    }
    if (toggleBtn) toggleBtn.disabled = true;
    return;
  }

  try {
    const urlObj = new URL(tabUrl);
    if (hostEl) hostEl.textContent = urlObj.host;
    const { tier } = detectEnvironmentTier(urlObj.host);
    if (tierEl) {
      tierEl.textContent = tier;
      tierEl.className = `tier-pill tier-${tier}`;
    }

    const detected = detectCpiArtifact(tabUrl);
    if (flowEl) {
      flowEl.textContent = detected ? `${detected.artifactId} (${detected.artifactType})` : 'Overview';
    }

    const tabId = activeTab.id;
    toggleBtn?.addEventListener('click', async () => {
      if (toggleBtn) toggleBtn.disabled = true;
      const resp = await sendMessageToTab<{ ok?: boolean }>(tabId, { type: 'toggle-drawer' });
      if (resp?.ok) {
        window.close();
        return;
      }
      if (toggleBtn) toggleBtn.disabled = false;
      if (statusEl) statusEl.textContent = 'RELOAD TAB';
      if (hintEl) {
        hintEl.textContent = 'Refresh this SAP page once to activate Integration Sweet on this tab.';
      }
    });
  } catch {
    if (hostEl) hostEl.textContent = 'Error parsing tab URL';
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', () => {
    void initPopup();
  });
}
