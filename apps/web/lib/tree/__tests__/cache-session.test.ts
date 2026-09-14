// @vitest-environment jsdom
import { IDBFactory } from "fake-indexeddb";
import { afterEach, expect, it, vi } from "vitest";
const payload = { persons: [], relations: [] };
const tree = "tree",
  owner = { userId: "owner", treeId: tree, accessScope: "owner:1" };
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});
async function setup() {
  vi.stubGlobal("indexedDB", new IDBFactory());
  return import("../cache");
}
it("never reads or writes without an authorized tree context and isolates account/scope changes", async () => {
  const c = await setup();
  await c.saveTreePayload(tree, payload, "v2:1:1");
  expect(await c.loadTreePayload(tree)).toBeNull();
  const off = c.authorizeTreeCache(tree, owner);
  await c.saveTreePayload(tree, payload, "v2:1:1");
  expect((await c.loadTreePayload(tree))?.version).toBe("v2:1:1");
  off();
  expect(await c.loadTreePayload(tree)).toBeNull();
  c.authorizeTreeCache(tree, { ...owner, userId: "another" });
  expect(await c.loadTreePayload(tree)).toBeNull();
  c.authorizeTreeCache(tree, { ...owner, accessScope: "viewer:2" });
  expect(await c.loadTreePayload(tree)).toBeNull();
  c.authorizeTreeCache(tree, owner);
  await c.clearTreeCacheSession();
  c.authorizeTreeCache(tree, owner);
  expect(await c.loadTreePayload(tree)).toBeNull();
});
it("removes legacy unscoped entries on upgrade", async () => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.open("familytree", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("trees");
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction("trees", "readwrite");
      tx.objectStore("trees").put(
        { payload, version: "legacy", savedAt: Date.now() },
        tree,
      );
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
    };
  });
  const c = await import("../cache");
  c.authorizeTreeCache(tree, owner);
  expect(await c.loadTreePayload(tree)).toBeNull();
  const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
    const req = indexedDB.open("familytree", 2);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const keys = req.result
        .transaction("trees")
        .objectStore("trees")
        .getAllKeys();
      keys.onsuccess = () => resolve(keys.result);
    };
  });
  expect(keys).toEqual([]);
});
it("cancels pending optimistic writes at signout and rejects a late load", async () => {
  const c = await setup();
  c.authorizeTreeCache(tree, owner);
  await c.saveTreePayload(tree, payload, "v2:1:1");
  c.schedulePayloadWrite(tree, payload);
  const read = c.loadTreePayload(tree);
  const clear = c.clearTreeCacheSession();
  expect(await read).toBeNull();
  await clear;
  c.authorizeTreeCache(tree, owner);
  await new Promise((resolve) => setTimeout(resolve, 170));
  expect(await c.loadTreePayload(tree)).toBeNull();
});
