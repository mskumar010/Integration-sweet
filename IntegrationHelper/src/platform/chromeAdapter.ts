/**
 * Unified Browser Extension Platform Boundary.
 * Centralizes all chrome.* API calls with context-invalidation guards,
 * runtime.lastError handling, and message sender/payload validation.
 */

import { isExtensionAlive } from '../common/sandbox';
import { logger } from '../common/logger';
import type { ExtensionMessage } from '../types/messages';

export { isExtensionAlive };

export type StorageAreaName = 'local' | 'sync';

function getStorageArea(area: StorageAreaName): chrome.storage.StorageArea | null {
  if (!isExtensionAlive()) return null;
  try {
    return typeof chrome !== 'undefined' ? chrome.storage?.[area] ?? null : null;
  } catch {
    return null;
  }
}

export async function storageGet<T = Record<string, unknown>>(
  area: StorageAreaName,
  keys?: string | string[] | null
): Promise<T> {
  const store = getStorageArea(area);
  if (!store) return {} as T;

  return new Promise<T>((resolve) => {
    try {
      store.get(keys ?? null, (items) => {
        const err = typeof chrome !== 'undefined' ? chrome.runtime?.lastError : undefined;
        if (err) {
          logger.warn(`[platform] storage.${area}.get failed:`, err.message);
          resolve({} as T);
          return;
        }
        resolve((items ?? {}) as T);
      });
    } catch (err) {
      logger.warn(`[platform] storage.${area}.get threw:`, err);
      resolve({} as T);
    }
  });
}

export async function storageSet(
  area: StorageAreaName,
  items: Record<string, unknown>
): Promise<boolean> {
  const store = getStorageArea(area);
  if (!store) return false;

  return new Promise<boolean>((resolve) => {
    try {
      store.set(items, () => {
        const err = typeof chrome !== 'undefined' ? chrome.runtime?.lastError : undefined;
        if (err) {
          logger.warn(`[platform] storage.${area}.set failed:`, err.message);
          resolve(false);
          return;
        }
        resolve(true);
      });
    } catch (err) {
      logger.warn(`[platform] storage.${area}.set threw:`, err);
      resolve(false);
    }
  });
}

export async function storageRemove(
  area: StorageAreaName,
  keys: string | string[]
): Promise<boolean> {
  const store = getStorageArea(area);
  if (!store) return false;

  return new Promise<boolean>((resolve) => {
    try {
      store.remove(keys, () => {
        const err = typeof chrome !== 'undefined' ? chrome.runtime?.lastError : undefined;
        if (err) {
          logger.warn(`[platform] storage.${area}.remove failed:`, err.message);
          resolve(false);
          return;
        }
        resolve(true);
      });
    } catch (err) {
      logger.warn(`[platform] storage.${area}.remove threw:`, err);
      resolve(false);
    }
  });
}

export function onStorageChanged(
  listener: (changes: Record<string, chrome.storage.StorageChange>, areaName: string) => void
): () => void {
  if (!isExtensionAlive()) return () => {};
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
      chrome.storage.onChanged.addListener(listener);
      return () => {
        try {
          chrome.storage?.onChanged?.removeListener(listener);
        } catch {
          // Ignore teardown errors on invalidated context
        }
      };
    }
  } catch {
    // Ignore
  }
  return () => {};
}

export function getExtensionUrl(path: string): string {
  if (!isExtensionAlive()) return path;
  try {
    return chrome.runtime.getURL(path);
  } catch {
    return path;
  }
}

export function getManifestVersion(): string {
  if (!isExtensionAlive()) return '1.0.4';
  try {
    return chrome.runtime.getManifest().version || '1.0.4';
  } catch {
    return '1.0.4';
  }
}

export function isValidExtensionSender(sender: chrome.runtime.MessageSender): boolean {
  if (!isExtensionAlive()) return false;
  try {
    return !sender.id || sender.id === chrome.runtime.id;
  } catch {
    return false;
  }
}

export function isExtensionMessage(msg: unknown): msg is ExtensionMessage {
  return Boolean(msg && typeof msg === 'object' && typeof (msg as ExtensionMessage).type === 'string');
}

export function addRuntimeMessageListener(
  handler: (
    message: ExtensionMessage,
    sender: chrome.runtime.MessageSender,
    sendResponse: (response?: unknown) => void
  ) => boolean | void
): () => void {
  if (!isExtensionAlive()) return () => {};
  try {
    if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
      const wrapped = (
        rawMsg: unknown,
        sender: chrome.runtime.MessageSender,
        sendResponse: (response?: unknown) => void
      ): boolean => {
        if (!isValidExtensionSender(sender) || !isExtensionMessage(rawMsg)) {
          sendResponse({ success: false, error: 'Unauthorized or invalid message' });
          return false;
        }
        return Boolean(handler(rawMsg, sender, sendResponse));
      };
      chrome.runtime.onMessage.addListener(wrapped);
      return () => {
        try {
          chrome.runtime?.onMessage?.removeListener(wrapped);
        } catch {
          // Ignore
        }
      };
    }
  } catch {
    // Ignore
  }
  return () => {};
}

export async function queryActiveTab(): Promise<chrome.tabs.Tab | null> {
  if (!isExtensionAlive()) return null;
  try {
    if (typeof chrome !== 'undefined' && chrome.tabs?.query) {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      return tabs[0] ?? null;
    }
  } catch (err) {
    logger.warn('[platform] tabs.query failed:', err);
  }
  return null;
}

export async function sendMessageToTab<T = unknown>(
  tabId: number,
  message: ExtensionMessage
): Promise<T | null> {
  if (!isExtensionAlive()) return null;
  return new Promise<T | null>((resolve) => {
    try {
      chrome.tabs.sendMessage(tabId, message, (response: T) => {
        const err = chrome.runtime?.lastError;
        if (err) {
          logger.debug('[platform] tabs.sendMessage failed:', err.message);
          resolve(null);
          return;
        }
        resolve(response ?? null);
      });
    } catch {
      resolve(null);
    }
  });
}

export async function openNewTab(url: string): Promise<void> {
  if (!url) return;
  if (isExtensionAlive() && typeof chrome !== 'undefined' && chrome.tabs?.create) {
    try {
      await chrome.tabs.create({ url });
      return;
    } catch {
      // Fall back to window.open if tabs API is unavailable (e.g. content script)
    }
  }
  if (typeof window !== 'undefined' && window.open) {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}
