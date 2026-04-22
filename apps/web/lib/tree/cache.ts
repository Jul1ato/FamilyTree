// Client-side cache for the tree payload. Keeps a copy of the last-seen
// {payload, version} per tree in IndexedDB so return visits (including
// browser back/forward) can paint from the cache while we revalidate
// against the server in the background.
//
// No external dep — a single object store with a tiny Promise wrapper.
// IDB is async by design, but the API surface here is small enough that
// we don't need `idb` or `idb-keyval`.

import type { TreePayload } from "./types";

const DB_NAME = "familytree";
const DB_VERSION = 1;
const STORE = "trees";

export interface CachedTree {
  payload: TreePayload;
  version: string; // fingerprint from get_tree_version RPC
  savedAt: number; // Date.now() when written — for future TTL / diagnostics
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("IndexedDB is not available"));
  }
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

export async function loadTreePayload(treeId: string): Promise<CachedTree | null> {
  try {
    const db = await openDb();
    return await new Promise<CachedTree | null>((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).get(treeId);
      req.onsuccess = () => resolve((req.result as CachedTree | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    // Private browsing, disabled storage, quota errors — fall through to
    // a non-cached code path. The server still has the data.
    return null;
  }
}

export async function saveTreePayload(
  treeId: string,
  payload: TreePayload,
  version: string
): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      const entry: CachedTree = { payload, version, savedAt: Date.now() };
      tx.objectStore(STORE).put(entry, treeId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Same as above — caching is best-effort.
  }
}

export async function deleteTreePayload(treeId: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).delete(treeId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore.
  }
}
