import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/tree/fetch", () => ({ normalizeTreePayload: (payload: unknown) => payload }));
import { fetchReviewPersons } from "../review-persons";
import type { SupabaseClient } from "@supabase/supabase-js";
describe("review candidate read", () => {
  it("paginates all matching candidates without reading relationships", async () => {
    const query: any = { select: vi.fn(() => query), eq: vi.fn(() => query), order: vi.fn(() => query), range: vi.fn() };
    query.range.mockResolvedValueOnce({ data: Array.from({ length: 500 }, (_, i) => ({ id: String(i), bp: { name: "Delft" }, dp: null })), error: null })
      .mockResolvedValueOnce({ data: [{ id: "last", bp: null, dp: null }], error: null })
      .mockResolvedValue({ data: [], error: null });
    const db = { from: vi.fn(() => query) };
    const people = await fetchReviewPersons(db as unknown as SupabaseClient, "tree");
    expect(people).toHaveLength(501);
    expect(query.range.mock.calls).toEqual([[0, 499], [500, 999], [1000, 1499], [1500, 1999]]);
    expect(query.eq).toHaveBeenCalledWith("hidden", false);
    expect(query.eq).toHaveBeenCalledWith("tree_id", "tree");
    expect(db.from.mock.calls).toEqual([["persons"], ["persons"], ["persons"], ["persons"]]);
  });
  it("fails closed on a database error instead of building a partial plan", async () => {
    const query: any = { select: () => query, eq: () => query, order: () => query, range: async () => ({ data: null, error: new Error("denied") }) };
    await expect(fetchReviewPersons({ from: () => query } as unknown as SupabaseClient, "tree")).rejects.toThrow("denied");
  });
});
