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
function database(error: unknown = null, people = [{id:"jan", name:"Jan Meijer", birth_date:"1844"}]) {
  const makeQuery = (data:unknown) => ({
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    ilike: vi.fn().mockReturnThis(),
    limit: vi.fn().mockResolvedValue({ data, error }),
  });
  const query = makeQuery(rows), personQuery = makeQuery(people);
  const from = vi.fn((table:string) => table === "persons" ? personQuery : query);
  return { db: { from } as unknown as SupabaseClient, from, query, personQuery };
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.enabled.mockReturnValue(true);
  mocks.context.mockResolvedValue({
    persons: [{ id: "jan", name: "Jan Meijer", birth: "1844" }],
  });
});
it("uses the caller's database client and scopes saved cases to this tree", async () => {
  const { db, from, query, personQuery } = database();
  const result = await readResearchBootstrap(db, "tree");
  expect(from).toHaveBeenCalledWith("research_investigations");
  expect(query.eq).toHaveBeenCalledWith("tree_id", "tree");
  expect(query.limit).toHaveBeenCalledWith(50);
  expect(mocks.context).not.toHaveBeenCalled();
  expect(from).toHaveBeenCalledWith("persons");
  expect(personQuery.select).toHaveBeenCalledWith("id,name,birth_date");
  expect(personQuery.eq).toHaveBeenCalledWith("tree_id", "tree");
  expect(personQuery.eq).toHaveBeenCalledWith("alive", false);
  expect(personQuery.eq).toHaveBeenCalledWith("hidden", false);
  expect(personQuery.limit).toHaveBeenCalledWith(30);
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
it("uses a bounded literal, case-insensitive ancestor search", async () => {
  const { db, personQuery } = database();
  expect((await readResearchIndex(db, "tree", "MEIJER")).persons).toHaveLength(
    1,
  );
  expect(personQuery.ilike).toHaveBeenCalledWith("name", "%MEIJER%");
  await readResearchIndex(db,"tree","50%_\\");
  expect(personQuery.ilike).toHaveBeenCalledWith("name", "%50\\%\\_\\\\%");
});
it("does not query people when refreshing only investigations", async () => {
  const { db, from } = database();
  expect((await readResearchIndex(db,"tree")).persons).toEqual([]);
  expect(from).not.toHaveBeenCalledWith("persons");
});
