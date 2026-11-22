/**
 * IntegrationHelper Isolated-World Content Script.
 * Runs in an isolated world on SAP Integration Suite pages at document_idle.
 * Handles DOM instrumentation, Shadow DOM drawer initialization,
 * sequence flow arrow trace badges, environment safety stripe,
 * and secure postMessage communication with pageBridge.ts.
 */

import { logger } from '../common/logger';
import { isExtensionAlive, safeRun } from '../common/sandbox';
import { Drawer } from './ui/drawer';
import drawerCss from './ui/drawer.css';
import { EnvironmentStripe } from './cpi/environmentStripe';
import { TraceBadgeManager } from './cpi/traceBadges';
import type { BridgeMessage } from '../types/messages';

let drawerInstance: Drawer | null = null;
const sessionNonce = Math.random().toString(36).substring(2, 15);

async function initContentScript(): Promise<void> {
  if (!isExtensionAlive()) {
    logger.warn('Content script initiated after extension context invalidated.');
    return;
  }

  // Prevent duplicate execution
  const win = window as unknown as { __IH_CONTENT_INITIALIZED__?: boolean; __IH_DRAWER__?: Drawer };
  if (win.__IH_CONTENT_INITIALIZED__) {
    return;
  }
  win.__IH_CONTENT_INITIALIZED__ = true;

  logger.info('Initializing IntegrationHelper Content Script on:', window.location.href);

  // 1. Mount 3px non-shifting environment safety stripe on top header
  EnvironmentStripe.inject();

  // 2. Initialize Right-Docked Slide-Out Drawer inside Shadow DOM
  drawerInstance = new Drawer(drawerCss);
  drawerInstance.mount();
  win.__IH_DRAWER__ = drawerInstance;

  // 3. Initialize clickable trace badges on BPMN sequence flow arrows
  // Note: Clicking sequence flow envelope badges opens the centered floating big-screen modal (TraceModal)
  TraceBadgeManager.init((stepInfo) => {
    logger.info('BPMN Sequence Flow badge clicked:', stepInfo);
    if (drawerInstance) {
      drawerInstance.setSelectedStep(stepInfo);
    }
  });

  // 4. Extension messaging listener for Popup & Background actions
  if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (message.type === 'TOGGLE_DRAWER') {
        drawerInstance?.toggle();
        sendResponse({ success: true, isOpen: drawerInstance?.isExpanded() });
        return true;
      }
      if (message.type === 'OPEN_DRAWER') {
        if (message.tab) {
          drawerInstance?.switchTab(message.tab);
        }
        drawerInstance?.open();
        sendResponse({ success: true, isOpen: true });
        return true;
      }
      return false;
    });
  }

  // 5. Secure postMessage channel with MAIN-world bridge (pageBridge.ts)
  window.addEventListener('message', (event: MessageEvent<BridgeMessage>) => {
    if (event.source !== window) return;
    const msg = event.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.source !== 'integration-helper-page' || msg.nonce !== sessionNonce) return;

    logger.debug('Content script received validated bridge message:', msg.action, msg.payload);
  });

  // Handshake ping with MAIN-world bridge
  window.postMessage(
    {
      source: 'integration-helper-content',
      nonce: sessionNonce,
      action: 'ping',
    } as BridgeMessage,
    '*'
  );
}

// Execute within safe error boundary
safeRun('content-script-init', initContentScript);
