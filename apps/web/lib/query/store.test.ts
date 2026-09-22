import { describe, it, expect, vi } from "vitest";
import {
  QueryStore,
  QueryError,
  retryAfterMs,
  queryKey,
  MAX_BYTES,
  type Key,
} from "./store";
const key: Key = {
  userId: "u",
  treeId: "t",
  accessScope: "viewer:1",
  resource: "insights",
};
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
describe("session query store", () => {
  it("normalizes queries and isolates users, trees and access scopes", () => {
    expect(queryKey({ ...key, query: { b: 2, a: 1 } })).toBe(
      queryKey({ ...key, query: { a: 1, b: 2 } }),
    );
    for (const changed of [
      { userId: "other" },
      { treeId: "other" },
      { accessScope: "editor:2" },
    ])
      expect(queryKey({ ...key, ...changed })).not.toBe(queryKey(key));
  });
  it("reuses 30-second data, deduplicates and retains content during refresh", async () => {
    let now = 100;
    const store = new QueryStore(() => now);
    const pending = deferred<number>();
    const load = vi.fn(() => pending.promise);
    store.set(key, 1);
    now += 29999;
    await store.fetch(key, load);
    expect(load).not.toHaveBeenCalled();
    now++;
    const a = store.fetch(key, load),
      b = store.fetch(key, load);
    expect(a).toBe(b);
    await Promise.resolve();
    expect(load).toHaveBeenCalledTimes(1);
    expect(store.read(key).data).toBe(1);
    pending.resolve(2);
    await a;
    expect(store.read(key).data).toBe(2);
  });
  it("retains loaded content on a failed refresh and clears an entire inaccessible tree", async () => {
    const denied = vi.fn(),
      store = new QueryStore(() => 100, denied);
    store.set(key, 1);
    store.set({ ...key, resource: "photos" }, 2);
    await store.fetch(
      key,
      async () => {
        throw new QueryError(503, "down");
      },
      true,
    );
    expect(store.read(key).data).toBe(1);
    expect(store.read(key).error).toBeTruthy();
    await store.fetch(
      key,
      async () => {
        throw new QueryError(403, "forbidden");
      },
      true,
    );
    expect(store.read(key).data).toBeUndefined();
    expect(store.read({ ...key, resource: "photos" }).data).toBeUndefined();
    expect(denied).toHaveBeenCalled();
  });
  it("cancels only when the final consumer leaves and ignores late responses", async () => {
    const store = new QueryStore(),
      pending = deferred<number>();
    let signal: AbortSignal | undefined;
    const off1 = store.subscribe(key, () => {}),
      off2 = store.subscribe(key, () => {});
    const request = store.fetch(key, (s) => {
      signal = s;
      return pending.promise;
    });
    await Promise.resolve();
    off1();
    expect(signal?.aborted).toBe(false);
    off2();
    expect(signal?.aborted).toBe(true);
    pending.resolve(1);
    await request;
    expect(store.read(key).data).toBeUndefined();
  });
  it("does not allow an obsolete fetch to overwrite a successful mutation", async () => {
    const store = new QueryStore(),
      pending = deferred<number>();
    const request = store.fetch(key, () => pending.promise);
    await Promise.resolve();
    store.set(key, 2);
    pending.resolve(1);
    await request;
    expect(store.read(key).data).toBe(2);
  });
  it("invalidation rejects stale responses and refreshes only active matching resources", async () => {
    const store = new QueryStore(),
      old = deferred<number>();
    let n = 0;
    const loader = () => (++n === 1 ? old.promise : Promise.resolve(2));
    const off = store.subscribe(key, () => {});
    const a = store.fetch(key, loader);
    await Promise.resolve();
    store.invalidate({ treeId: "t", resource: "insights" });
    await Promise.resolve();
    old.resolve(1);
    await a;
    await new Promise((r) => setTimeout(r, 0));
    expect(store.read(key).data).toBe(2);
    off();
  });
  it("evicts inactive LRU entries and honors the byte and five-minute caps", () => {
    let now = 1;
    const store = new QueryStore(() => now);
    store.set(key, 1);
    now += 300000;
    store.sweep();
    expect(store.read(key).data).toBeUndefined();
    for (let i = 0; i < 101; i++) {
      now++;
      store.set({ ...key, query: i }, i);
    }
    expect(store.read({ ...key, query: 0 }).data).toBeUndefined();
    expect(() => store.set(key, "x".repeat(MAX_BYTES))).toThrow(
      "query_capacity",
    );
  });
  it("clears pending work when the account changes and forbids sensitive resources", async () => {
    const store = new QueryStore(),
      pending = deferred<number>();
    const a = store.fetch(key, () => pending.promise);
    await Promise.resolve();
    store.clearSession();
    pending.resolve(1);
    await a;
    expect(store.read(key).data).toBeUndefined();
    expect(() =>
      store.read({ ...key, resource: "medical" as Key["resource"] }),
    ).toThrow("invalid_query_scope");
  });
});

it("bounds malformed Retry-After values and supports dates", () => {
  expect(retryAfterMs("60")).toBe(60000);
  expect(retryAfterMs("nonsense")).toBe(0);
  expect(retryAfterMs("-10")).toBe(0);
  expect(
    retryAfterMs(
      "Mon, 14 Sep 2026 12:01:00 GMT",
      Date.parse("2026-09-14T12:00:00Z"),
    ),
  ).toBe(60000);
});

it("preserves the original server read age and bounds clock skew",async()=>{
 const store=new QueryStore(()=>100000),load=vi.fn(async()=>2);
 store.set(key,1,false,69000);expect(store.read(key).updatedAt).toBe(69000);
 await store.fetch(key,load);expect(load).toHaveBeenCalledTimes(1);
 store.set(key,1,false,200000);expect(store.read(key).updatedAt).toBe(100000);
 store.set(key,1,false,NaN);expect(store.read(key).updatedAt).toBe(0);
});
