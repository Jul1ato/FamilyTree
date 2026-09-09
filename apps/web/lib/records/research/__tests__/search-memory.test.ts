import { expect, it } from "vitest";
import { rememberSearch } from "../search-memory";
import { emptyState, SearchQuery, type SearchHit } from "../contracts";
it("retains old leads and reports incomplete coverage when an investigation fills", () => {
  const state = emptyState();
  state.hits = Array.from(
    { length: 500 },
    (_, n) => ({ key: String(n), title: `Saved ${n}` }) as SearchHit,
  );
  const overflow = rememberSearch(state, SearchQuery.parse({ text: "Jan" }), {
    hits: [{ key: "new" } as SearchHit],
    total: 800,
    next: 20,
    status: "complete",
    warnings: [],
    facets: {},
  });
  expect(overflow).toBe(true);
  expect(state.hits[0].key).toBe("0");
  expect(state.hits).toHaveLength(500);
  expect(state.searches[0]).toMatchObject({ status: "partial", next: 20 });
  expect(state.outcome).toContain("not saved");
});
it("deduplicates the same record without declaring capacity exhausted", () => {
  const state = emptyState();
  state.hits = [{ key: "same", title: "Old" } as SearchHit];
  const full = rememberSearch(state, SearchQuery.parse({ text: "Jan" }), {
    hits: [{ key: "same", title: "Refreshed" } as SearchHit],
    total: 1,
    next: null,
    status: "complete",
    warnings: [],
    facets: {},
  });
  expect(full).toBe(false);
  expect(state.hits).toHaveLength(1);
  expect(state.hits[0].title).toBe("Refreshed");
});
