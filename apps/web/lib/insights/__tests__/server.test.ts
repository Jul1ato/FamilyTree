import { describe, it, expect, vi, beforeEach } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
const mocks = vi.hoisted(() => ({
  client: vi.fn(),
  fresh: vi.fn(),
  payload: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: mocks.client,
}));
vi.mock("@/lib/supabase/ensure-session", () => ({
  ensureFreshSession: mocks.fresh,
}));
vi.mock("@/lib/tree/fetch", () => ({ fetchRawPayload: mocks.payload }));
import {
  insightsAccess,
  loadDivorces,
  loadInsights,
  evidence,
  parseQuery,
} from "../server";
import { computeSnapshot } from "../engine";
import { querySchema, relationKey } from "../types";
import type { TreePerson } from "@/lib/tree/types";
const person = (id: string, hidden = false) =>
  ({
    id,
    name: id,
    hidden,
    isPlaceholder: false,
    gender: "X",
    surname: "",
    firstName: "",
    birth: null,
    death: null,
    alive: null,
  }) as TreePerson;
function database(
  member: unknown = { role: "viewer" },
  user: unknown = { id: "user" },
) {
  const chain = {
    select: vi.fn(),
    eq: vi.fn(),
    maybeSingle: vi.fn().mockResolvedValue({ data: member, error: null }),
  };
  chain.select.mockReturnValue(chain);
  chain.eq.mockReturnValue(chain);
  return {
    rpc: vi.fn().mockResolvedValue({data:{graph:"1",insights:"1",access:"1",scope:"viewer:1"},error:null}),
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user } }) },
    from: vi.fn().mockReturnValue(chain),
  };
}
vi.mock("next/cache",()=>({unstable_cache:(fn:unknown)=>fn}));
beforeEach(() => vi.clearAllMocks());
describe("access boundary", () => {
  it("rejects anonymous and nonmembers before loading any payload", async () => {
    mocks.client.mockResolvedValue(database(null, null));
    await expect(
      insightsAccess("11111111-1111-4111-8111-111111111111"),
    ).rejects.toMatchObject({ status: 401 });
    mocks.client.mockResolvedValue(database(null));
    await expect(
      loadInsights(
        "11111111-1111-4111-8111-111111111111",
        querySchema.parse({}),
      ),
    ).rejects.toMatchObject({ status: 403 });
    expect(mocks.payload).not.toHaveBeenCalled();
  });
  it("rechecks membership on every call", async () => {
    const db = database();
    mocks.client.mockResolvedValue(db);
    await insightsAccess("11111111-1111-4111-8111-111111111111");
    mocks.client.mockResolvedValue(database(null));
    await expect(
      insightsAccess("11111111-1111-4111-8111-111111111111"),
    ).rejects.toMatchObject({ status: 403 });
  });
  it("starts event reads while the tree payload is still loading", async () => {
    const db = database();
    const membership = db.from();
    const eventQuery = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      range: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    db.from.mockImplementation((table?: string) =>
      table === "life_events" ? eventQuery : membership,
    );
    mocks.client.mockResolvedValue(db);
    let resolvePayload!: (value: { persons: TreePerson[]; relations: [] }) => void;
    mocks.payload.mockReturnValue(new Promise((resolve) => { resolvePayload = resolve; }));
    const result = loadInsights(
      "11111111-1111-4111-8111-111111111111", querySchema.parse({}),
    );
    await vi.waitFor(() => expect(eventQuery.range).toHaveBeenCalledTimes(1));
    expect(mocks.payload).toHaveBeenCalledTimes(1);
    resolvePayload({ persons: [person("a")], relations: [] });
    expect((await result).snapshot.primary.people).toBe(1);
    expect(eventQuery.range).toHaveBeenCalledTimes(1);
  });
  it("rejects invalid query objects", () => {
    expect(() => parseQuery(new URL("https://test/?q=garbage"))).toThrow();
    expect(() =>
      parseQuery(
        new URL(
          "https://test/?q=" +
            encodeURIComponent(
              JSON.stringify({ scope: { direction: "all", generation: 3 } }),
            ),
        ),
      ),
    ).toThrow();
  });
});
describe("event privacy and pagination", () => {
  function eventDb(events: unknown[], relations: unknown[] = []) {
    const eventQuery = {
      select: vi.fn(),
      eq: vi.fn(),
      order: vi.fn(),
      range: vi.fn(),
    };
    eventQuery.select.mockReturnValue(eventQuery);
    eventQuery.eq.mockReturnValue(eventQuery);
    eventQuery.order.mockReturnValue(eventQuery);
    eventQuery.range.mockImplementation((start, end) =>
      Promise.resolve({ data: events.slice(start, end + 1), error: null }),
    );
    const relationQuery = { select: vi.fn(), eq: vi.fn(), in: vi.fn() };
    relationQuery.select.mockReturnValue(relationQuery);
    relationQuery.eq.mockReturnValue(relationQuery);
    relationQuery.in.mockImplementation((_column, ids) =>
      Promise.resolve({
        data: relations.filter((r) => ids.includes((r as { id: string }).id)),
        error: null,
      }),
    );
    const from = vi.fn((table) =>
      table === "life_events" ? eventQuery : relationQuery,
    );
    return {
      db: { from } as unknown as SupabaseClient,
      from,
      eventQuery,
      relationQuery,
    };
  }
  const payload = {
    persons: [person("a"), person("b"), person("h", true)],
    relations: [
      ["a", "b", 1, null, null, null, null, "married"],
      ["a", "h", 1, null, null, null, null, "married"],
    ] as import("@/lib/tree/types").TreeRelation[],
  };
  it("filters hidden owners/endpoints, nonpartners, missing and dangling relations", async () => {
    const { db, relationQuery } = eventDb(
      [
        { id: "ok", person_id: null, relation_id: "r", event_date: "1950" },
        { id: "bad1", person_id: "h", relation_id: "private" },
        { id: "bad2", person_id: "a", relation_id: "secret" },
        { id: "bad3", person_id: "a", relation_id: "gone" },
        { id: "bad4", person_id: null, relation_id: null },
        { id: "bad5", person_id: "a", relation_id: "nonpartner" },
      ],
      [
        { id: "r", person1_id: "a", person2_id: "b" },
        { id: "secret", person1_id: "a", person2_id: "h" },
        { id: "nonpartner", person1_id: "a", person2_id: "c" },
      ],
    );
    expect(await loadDivorces(db, "tree", payload)).toEqual([
      {
        id: "ok",
        personId: null,
        relationKey: relationKey("a", "b"),
        date: "1950",
      },
    ]);
    expect(relationQuery.in).toHaveBeenCalledWith("id", [
      "r",
      "secret",
      "gone",
      "nonpartner",
    ]);
    expect(relationQuery.eq).toHaveBeenCalledWith("kind", "partner");
  });
  it("reads beyond 1000 events without querying relations for person-only events", async () => {
    const events = Array.from({ length: 1001 }, (_, i) => ({
      id: String(i),
      person_id: "a",
      relation_id: null,
      event_date: "1950",
    }));
    const { db, from, eventQuery } = eventDb(events);
    expect(await loadDivorces(db, "tree", payload)).toHaveLength(1001);
    expect(eventQuery.range).toHaveBeenLastCalledWith(1000, 1999);
    expect(from).not.toHaveBeenCalledWith("relations");
  });
  it("deduplicates relation IDs and batches lookups at 100", async () => {
    const relations = Array.from({ length: 205 }, (_, i) => ({
      id: String(i),
      person1_id: "a",
      person2_id: "b",
    }));
    const events = [...relations, relations[0]].map((r, i) => ({
      id: String(i),
      person_id: null,
      relation_id: r.id,
      event_date: "1950",
    }));
    const { db, relationQuery } = eventDb(events, relations);
    expect(await loadDivorces(db, "tree", payload)).toHaveLength(206);
    expect(relationQuery.in.mock.calls.map((call) => call[1].length)).toEqual([
      100, 100, 5,
    ]);
  });
  it("propagates database codes without exposing messages", async () => {
    const { db, eventQuery } = eventDb([]);
    eventQuery.range.mockResolvedValue({
      data: null,
      error: { code: "57014", message: "private data" },
    });
    await expect(loadDivorces(db, "tree", payload)).rejects.toMatchObject({
      status: 500,
      code: "57014",
      message: "query_failed",
    });
  });
});
describe("evidence", () => {
  it("separates observation counts from people and paginates", () => {
    const payload = {
      persons: Array.from({ length: 31 }, (_, i) => person(String(i))),
      relations: [],
    };
    const snapshot = computeSnapshot(payload, [], querySchema.parse({}));
    const page = evidence(snapshot, payload, "gender", null, false, 1);
    expect(page.totalRecords).toBe(31);
    expect(page.people).toHaveLength(6);
    expect(page.totalPeople).toBe(31);
    expect(() =>
      evidence(snapshot, payload, "gender", "fabricated", false, 0),
    ).toThrow();
  });
});
