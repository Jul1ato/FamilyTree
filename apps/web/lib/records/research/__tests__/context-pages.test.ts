import { expect, it, vi } from "vitest";
import { readContextPages } from "../context-pages";
it("handles a server cap smaller than the requested page size", async () => {
  const read = vi.fn(async (from: number) => ({ data: Array.from({length: Math.min(100, 250 - from)}, (_, n) => n + from), count: 250, error: null }));
  expect(await readContextPages(read, 1000)).toHaveLength(250);
  expect(read.mock.calls.map(c => c[0])).toEqual([0, 100, 200]);
});
it("rejects oversized contexts before AI work", async () => {
  await expect(readContextPages(async () => ({ data: [], count: 20001, error: null }), 20000)).rejects.toThrow("context_unavailable_or_too_large");
});
it("does not mistake an incomplete page for hidden relatives", async () => {
  await expect(readContextPages(async () => ({ data: [], count: 20, error: null }), 100)).rejects.toThrow("context_incomplete");
});
it("stops when the counted population changes between pages", async () => {
  const read = vi.fn().mockResolvedValueOnce({ data: [1], count: 2, error: null }).mockResolvedValueOnce({ data: [2], count: 3, error: null });
  await expect(readContextPages(read, 10)).rejects.toThrow("context_incomplete");
});
