// Client-side cache for the tree payload. Keeps a copy of the last-seen
// {payload, version} per tree in IndexedDB so return visits (including
// browser back/forward) can paint from the cache while we revalidate
// against the server in the background.
//
// No external dep — a single object store with a tiny Promise wrapper.
// IDB is async by design, but the API surface here is small enough that
// we don't need `idb` or `idb-keyval`.

import type { TreePayload } from "./types";
import type { Scope } from '@/lib/query/store';

const DB_NAME = "familytree";
const DB_VERSION = 2;
const STORE = "trees";
const contexts=new Map<string,Scope>();
let sessionGeneration=0;
export function authorizeTreeCache(treeId:string,scope:Scope){
  contexts.set(treeId,scope);
  return ()=>{if(contexts.get(treeId)===scope)contexts.delete(treeId);};
}
function scopedKey(treeId:string){const scope=contexts.get(treeId);return scope?JSON.stringify([scope.userId,treeId,scope.accessScope,'visible','schema-v2']):null;}
export async function clearTreeCacheSession(){
  sessionGeneration++;contexts.clear();
  for(const pending of pendingWrites.values())clearTimeout(pending.timer);pendingWrites.clear();
  try {const db=await openDb();await new Promise<void>((resolve,reject)=>{const tx=db.transaction(STORE,'readwrite');tx.objectStore(STORE).clear();tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);});}catch{/* optional storage */}
}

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
    // Opens queued behind another tab's pending upgrade may never receive
    // onblocked. Never make optional browser storage gate the server read.
    const timer = setTimeout(() => reject(new Error("Tree cache open timed out")), 250);
    req.onupgradeneeded = () => {
      const db = req.result;
      // Version 1 keys had no user/scope. Never migrate their family contents.
      if(db.objectStoreNames.contains(STORE))db.deleteObjectStore(STORE);
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE);
      }
    };
    // A tab from the previous release can keep version 1 open. Storage is
    // optional: do not hold the server payload fetch behind that tab's upgrade.
    req.onblocked = () => {
      clearTimeout(timer);
      reject(new Error("Tree cache upgrade is blocked"));
    };
    req.onsuccess = () => {
      clearTimeout(timer);
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      // A previously blocked request may complete after the old tab closes.
      // The original callers already fell back; future calls can use the cache.
      dbPromise = Promise.resolve(db);
      resolve(db);
    };
    req.onerror = () => { clearTimeout(timer); reject(req.error); };
  });
  return dbPromise;
}

export async function loadTreePayload(treeId: string): Promise<CachedTree | null> {
  const key=scopedKey(treeId),generation=sessionGeneration;if(!key)return null;
  try {
    const db = await openDb();
    return await new Promise<CachedTree | null>((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).get(key);
      req.onsuccess = () => resolve(generation===sessionGeneration&&scopedKey(treeId)===key?((req.result as CachedTree | undefined) ?? null):null);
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
  const key=scopedKey(treeId),generation=sessionGeneration;if(!key)return;
  try {
    const db = await openDb();
    if(generation!==sessionGeneration||key!==scopedKey(treeId))return;
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      const entry: CachedTree = { payload, version, savedAt: Date.now() };
      tx.objectStore(STORE).put(entry, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Same as above — caching is best-effort.
  }
}

export async function deleteTreePayload(treeId: string): Promise<void> {
  const key=scopedKey(treeId);if(!key)return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore.
  }
}

// Debounced payload writer for optimistic-patch flows. Multiple rapid
// patchPerson / patchRelations / prefetch-merge calls would otherwise
// each serialize + write the full ~550KB payload to IDB. Coalescing
// within a 150ms window drops a typical rapid-edit burst from 3-5
// writes to 1.
//
// Version is always "" for debounced writes — optimistic patches can't
// know the canonical server fingerprint. Real revalidation responses
// continue to call saveTreePayload directly with their real version.
//
// A pagehide listener flushes any outstanding write so edits aren't
// lost on navigation / close. pagehide is the recommended event; it
// fires on navigations and in iOS Safari on background, where
// beforeunload is unreliable.
const PAYLOAD_DEBOUNCE_MS = 150;

const pendingWrites = new Map<
  string,
  { payload: TreePayload; timer: ReturnType<typeof setTimeout>; key:string }
>();

export function schedulePayloadWrite(treeId: string, payload: TreePayload): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent('tree-data-changed',{detail:{treeId}}));
  const key=scopedKey(treeId);if(!key)return;
  const existing = pendingWrites.get(treeId);
  if (existing) clearTimeout(existing.timer);
  const timer = setTimeout(() => {
    pendingWrites.delete(treeId);
    if(scopedKey(treeId)===key)void saveTreePayload(treeId, payload, "");
  }, PAYLOAD_DEBOUNCE_MS);
  pendingWrites.set(treeId, { payload, timer, key });
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => {
    if (pendingWrites.size === 0) return;
    for (const [treeId, { payload, timer, key }] of pendingWrites) {
      clearTimeout(timer);
      if(scopedKey(treeId)===key)void saveTreePayload(treeId, payload, "");
    }
    pendingWrites.clear();
  });
}
