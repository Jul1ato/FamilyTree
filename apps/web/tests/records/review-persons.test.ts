import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchReviewPersons } from "@/lib/records/review-persons";

function fixture(total: number, failOffset?: number) {
  const rows = Array.from({ length: total }, (_, id) => ({
    id: String(id), name: `Person ${id}`, alive: false, updated_at: "2026-09-24T00:00:00Z",
    bp: { name: "Amsterdam" }, dp: null,
  }));
  let active = 0;
  let peak = 0;
  const pending = new Map<number, () => void>();
  const ranges: number[] = [];
  const from = vi.fn((table: string) => {
    expect(table).toBe("persons");
    const filters: Array<[string, unknown]> = [];
    const query = {
      select: vi.fn(() => query),
      eq: vi.fn((key: string, value: unknown) => { filters.push([key, value]); return query; }),
      order: vi.fn((key: string) => { expect(key).toBe("id"); return query; }),
      range: vi.fn((start: number, end: number) => {
        expect(filters).toEqual([["tree_id", "tree"], ["hidden", false]]);
        expect(end - start + 1).toBe(500);
        ranges.push(start); active++; peak = Math.max(peak, active);
        return new Promise(resolve => {
          pending.set(start, () => {
            active--; pending.delete(start);
            resolve({ data: rows.slice(start, end + 1), error: start === failOffset ? new Error("denied") : null });
          });
        });
      }),
    };
    return query;
  });
  return { db: { from } as unknown as SupabaseClient, rows, ranges, pending, peak: () => peak };
}

describe("fresh review candidate pagination", () => {
  it("does not add speculative reads for a small tree", async () => {
    const f = fixture(12);
    const result = fetchReviewPersons(f.db, "tree");
    f.pending.get(0)!();
    expect((await result).map(p => p.id)).toEqual(f.rows.map(p => p.id));
    expect(f.ranges).toEqual([0]);
  });

  it("returns every candidate in order with bounded concurrency, even when pages finish out of order", async () => {
    const f = fixture(2301);
    const result = fetchReviewPersons(f.db, "tree");
    f.pending.get(0)!();
    await vi.waitFor(() => expect(f.pending.size).toBe(3));
    for (const offset of [1500, 500, 1000]) f.pending.get(offset)!();
    await vi.waitFor(() => expect(f.pending.size).toBe(3));
    for (const offset of [3000, 2500, 2000]) f.pending.get(offset)!();
    const persons = await result;
    expect(persons.map(p => p.id)).toEqual(f.rows.map(p => p.id));
    expect(persons[2300].birthPlace).toBe("Amsterdam");
    expect(persons[2300].updatedAt).toBe("2026-09-24T00:00:00Z");
    expect(f.peak()).toBe(3);
  });

  it("handles an exact page boundary without duplicating or truncating candidates", async () => {
    const f = fixture(1000);
    const result = fetchReviewPersons(f.db, "tree");
    f.pending.get(0)!();
    await vi.waitFor(() => expect(f.pending.size).toBe(3));
    for (const offset of [500, 1000, 1500]) f.pending.get(offset)!();
    expect((await result).map(p => p.id)).toEqual(f.rows.map(p => p.id));
  });

  it("fails the whole read when any concurrent page is denied", async () => {
    const f = fixture(1000, 1500);
    const result = expect(fetchReviewPersons(f.db, "tree")).rejects.toThrow("denied");
    f.pending.get(0)!();
    await vi.waitFor(() => expect(f.pending.size).toBe(3));
    for (const offset of [500, 1000, 1500]) f.pending.get(offset)!();
    await result;
  });
});
