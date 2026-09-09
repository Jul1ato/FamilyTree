import { beforeEach, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
const mocks = vi.hoisted(() => ({ enabled: vi.fn(), context: vi.fn() }));
vi.mock("../runtime", () => ({
  researchEnabled: mocks.enabled,
  queueConfigured: () => true,
}));
vi.mock("../access", () => ({
  contextFor: mocks.context,
  ResearchError: class extends Error {},
}));
import { readResearchBootstrap, readResearchIndex } from "../index";
const rows = [{ id: "case", title: "Find parents", status: "draft" }];
function database(error: unknown = null) {
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    limit: vi.fn().mockResolvedValue({ data: rows, error }),
  };
  const from = vi.fn(() => query);
  return { db: { from } as unknown as SupabaseClient, from, query };
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.enabled.mockReturnValue(true);
  mocks.context.mockResolvedValue({
    persons: [{ id: "jan", name: "Jan Meijer", birth: "1844" }],
  });
});
it("uses the caller's database client and scopes saved cases to this tree", async () => {
  const { db, from, query } = database();
  const result = await readResearchBootstrap(db, "tree");
  expect(from).toHaveBeenCalledWith("research_investigations");
  expect(query.eq).toHaveBeenCalledWith("tree_id", "tree");
  expect(query.limit).toHaveBeenCalledWith(50);
  expect(mocks.context).toHaveBeenCalledWith(db, "tree");
  expect(result).toMatchObject({
    enabled: true,
    investigations: rows,
    persons: [{ id: "jan" }],
  });
});
it("does not read research data in a disabled environment", async () => {
  mocks.enabled.mockReturnValue(false);
  const { db, from } = database();
  expect(await readResearchBootstrap(db, "tree")).toMatchObject({
    enabled: false,
    investigations: [],
    persons: [],
  });
  expect(from).not.toHaveBeenCalled();
  expect(mocks.context).not.toHaveBeenCalled();
});
it("preserves enabled layout on bootstrap failure while API refreshes still report failure", async () => {
  const { db } = database(new Error("offline"));
  expect(await readResearchBootstrap(db, "tree")).toMatchObject({
    enabled: true,
    error: true,
  });
  await expect(readResearchIndex(db, "tree")).rejects.toThrow(
    "research_unavailable",
  );
});
it("shares case-insensitive ancestor filtering with API searches", async () => {
  const { db } = database();
  expect((await readResearchIndex(db, "tree", "MEIJER")).persons).toHaveLength(
    1,
  );
  expect((await readResearchIndex(db, "tree", "other")).persons).toHaveLength(
    0,
  );
});
