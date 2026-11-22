/**
 * IntegrationHelper Action Popup Script.
 * Manifest V3 compliant.
 * Handles active tab tenant detection, slide-out drawer toggling,
 * and quick-navigation links.
 */

import { isCpiInjectedUrl } from '../common/urlMatcher';
import { detectEnvironmentTier } from '../content/cpi/tenant';

document.addEventListener('DOMContentLoaded', async () => {
  const versionEl = document.getElementById('popup-version');
  const hostEl = document.getElementById('tenant-host');
  const tierEl = document.getElementById('tenant-tier');
  const flowEl = document.getElementById('active-flow');
  const statusEl = document.getElementById('popup-status');
  const toggleBtn = document.getElementById('btn-toggle-drawer');

  // Set extension version from manifest
  if (typeof chrome !== 'undefined' && chrome.runtime?.getManifest) {
    const manifest = chrome.runtime.getManifest();
    if (versionEl) {
      versionEl.textContent = `v${manifest.version || '1.0.0'}`;
    }
  }

  // Query active tab in current window
  if (typeof chrome === 'undefined' || !chrome.tabs?.query) {
    if (hostEl) hostEl.textContent = 'Extension context unavailable';
    return;
  }

  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!activeTab || !activeTab.url || !activeTab.id) {
    if (hostEl) hostEl.textContent = 'No active tab';
    return;
  }

  const tabUrl = activeTab.url;
  const isCpi = isCpiInjectedUrl(tabUrl) || tabUrl.includes('127.0.0.1:8089') || tabUrl.includes('localhost');

  if (!isCpi) {
    if (hostEl) hostEl.textContent = 'Not an SAP CPI page';
    if (tierEl) {
      tierEl.textContent = 'N/A';
      tierEl.className = 'tier-pill';
    }
    if (statusEl) {
      statusEl.textContent = 'INACTIVE';
      statusEl.style.color = 'var(--text-muted)';
      statusEl.style.borderColor = 'var(--border)';
    }
    if (toggleBtn) {
      (toggleBtn as HTMLButtonElement).disabled = true;
      toggleBtn.style.opacity = '0.5';
      toggleBtn.style.cursor = 'not-allowed';
    }
    return;
  }

  // Parse tenant details
  try {
    const urlObj = new URL(tabUrl);
    const host = urlObj.host;
    if (hostEl) hostEl.textContent = host;

    const { tier } = detectEnvironmentTier(host);
    if (tierEl) {
      tierEl.textContent = tier;
      tierEl.className = `tier-pill tier-${tier}`;
    }

    // Check hash for active flow ID: #/shell/design/contentpackage/<pkg>/integrationflows/<flowId>
    const hash = urlObj.hash;
    const flowMatch = hash.match(/integrationflows\/([^/?]+)/i) || tabUrl.match(/Order_Processing_Flow/);
    if (flowEl) {
      flowEl.textContent = flowMatch ? (flowMatch[1] || 'Order_Processing_Flow') : 'Overview';
    }

    // Toggle Drawer Button
    toggleBtn?.addEventListener('click', () => {
      chrome.tabs.sendMessage(activeTab.id!, { type: 'TOGGLE_DRAWER' });
      window.close();
    });

    // Quick Action Links
    const origin = urlObj.origin;
    const setupLink = (btnId: string, path: string) => {
      const btn = document.getElementById(btnId);
      btn?.addEventListener('click', () => {
        const targetUrl = `${origin}${path}`;
        chrome.tabs.create({ url: targetUrl });
        window.close();
      });
    };

    setupLink('link-monitor', '/shell/monitoring/Overview');
    setupLink('link-design', '/shell/design');
    setupLink('link-keystore', '/shell/monitoring/SecurityMaterial');
    setupLink('link-queues', '/shell/monitoring/MessageQueues');
  } catch (err) {
    if (hostEl) hostEl.textContent = 'Error parsing tab URL';
  }
});
