/**
 * IntegrationHelper Background Service Worker.
 * Manifest V3 ephemeral service worker.
 * All listeners registered synchronously at top-level.
 * Zero mutable global state, no setInterval.
 */

import { logger } from '../common/logger';
import type { ExtensionMessage } from '../types/messages';

// Top-level listener: Extension installation / update
chrome.runtime.onInstalled.addListener((details) => {
  logger.info(`Extension installed/updated. Reason: ${details.reason}`);

  // Initialize default local preferences if not already set
  chrome.storage.local.get(['theme', 'drawerOpen'], (items) => {
    const defaults: Record<string, unknown> = {};
    if (items['theme'] === undefined) {
      defaults['theme'] = 'auto';
    }
    if (items['drawerOpen'] === undefined) {
      defaults['drawerOpen'] = false;
    }
    if (Object.keys(defaults).length > 0) {
      chrome.storage.local.set(defaults);
    }
  });
});

// Top-level listener: Extension message broker
chrome.runtime.onMessage.addListener(
  (
    message: ExtensionMessage,
    sender: chrome.runtime.MessageSender,
    sendResponse: (response?: unknown) => void
  ) => {
    logger.debug('Received extension message:', message, 'from tab:', sender.tab?.id);

    if (!message || typeof message.type !== 'string') {
      sendResponse({ success: false, error: 'Invalid message format' });
      return false;
    }

    switch (message.type) {
      case 'ping': {
        sendResponse({
          success: true,
          payload: {
            alive: true,
            version: chrome.runtime.getManifest().version,
            timestamp: Date.now(),
          },
        });
        return false;
      }
      case 'get-manifest-info': {
        const manifest = chrome.runtime.getManifest();
        sendResponse({
          success: true,
          payload: {
            name: manifest.name,
            version: manifest.version,
            manifest_version: manifest.manifest_version,
          },
        });
        return false;
      }
      default: {
        sendResponse({ success: false, error: `Unhandled message type: ${message.type}` });
        return false;
      }
    }
  }
);
