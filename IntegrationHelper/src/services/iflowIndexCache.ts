/**
 * IndexedDB Version-Delta Cache for Integration Suite Deep Search & Where-Used.
 * Stores extracted .iflw XML and script/mapping files per (host, flowId, version)
 * so unchanged flows require zero network requests on subsequent searches.
 */

import type { IFlowFile } from './deepSearchEngine';

export interface CachedIFlowBundle {
  key: string;
  host: string;
  id: string;
  name: string;
  packageId: string;
  version: string;
  xmlContent: string;
  files: IFlowFile[];
  updatedAt: number;
}

const DB_NAME = 'IntegrationSuiteDeepSearchDB';
const DB_VERSION = 1;
const STORE_NAME = 'iflowBundles';

function openDatabase(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
          store.createIndex('byHost', 'host', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function buildCacheKey(host: string, flowId: string): string {
  return `${host}::${flowId}`;
}

export async function getAllCachedBundlesForHost(host: string): Promise<Map<string, CachedIFlowBundle>> {
  const result = new Map<string, CachedIFlowBundle>();
  const db = await openDatabase();
  if (!db) return result;

  try {
    const rows = await new Promise<CachedIFlowBundle[]>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const index = store.index('byHost');
      const req = index.getAll(host);
      req.onsuccess = () => resolve(Array.isArray(req.result) ? (req.result as CachedIFlowBundle[]) : []);
      req.onerror = () => resolve([]);
    });
    for (const row of rows) {
      if (row?.id) result.set(row.id, row);
    }
  } finally {
    db.close();
  }
  return result;
}

export async function putCachedBundle(entry: CachedIFlowBundle): Promise<void> {
  const db = await openDatabase();
  if (!db) return;

  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } finally {
    db.close();
  }
}

export async function clearHostBundleCache(host: string): Promise<void> {
  const db = await openDatabase();
  if (!db) return;

  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const index = store.index('byHost');
      const req = index.getAllKeys(host);
      req.onsuccess = () => {
        const keys = Array.isArray(req.result) ? req.result : [];
        for (const key of keys) {
          store.delete(key);
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } finally {
    db.close();
  }
}
