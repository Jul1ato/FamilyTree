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
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user } }) },
    from: vi.fn().mockReturnValue(chain),
  };
}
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
  it("filters hidden relation endpoints, hidden event owners, and dangling relations", async () => {
    const chain = {
      select: vi.fn(),
      eq: vi.fn(),
      order: vi.fn(),
      range: vi.fn(),
    };
    chain.select.mockReturnValue(chain);
    chain.eq.mockReturnValue(chain);
    chain.order.mockReturnValue(chain);
    chain.range
      .mockResolvedValueOnce({
        data: [
          { id: "r", person1_id: "a", person2_id: "b" },
          { id: "secret", person1_id: "a", person2_id: "h" },
        ],
        error: null,
      })
      .mockResolvedValueOnce({
        data: [
          { id: "ok", person_id: null, relation_id: "r", event_date: "1950" },
          { id: "bad1", person_id: "h", relation_id: "r" },
          { id: "bad2", person_id: "a", relation_id: "secret" },
          { id: "bad3", person_id: "a", relation_id: "gone" },
        ],
        error: null,
      });
    const db = {
      from: vi.fn().mockReturnValue(chain),
    } as unknown as SupabaseClient;
    const result = await loadDivorces(db, "tree", {
      persons: [person("a"), person("b"), person("h", true)],
      relations: [
        ["a", "b", 1, null, null, null, null, "married"],
        ["a", "h", 1, null, null, null, null, "married"],
      ],
    });
    expect(result).toEqual([
      {
        id: "ok",
        personId: null,
        relationKey: relationKey("a", "b"),
        date: "1950",
      },
    ]);
  });
  it("reads beyond the default 1000-row limit", async () => {
    const chain = {
      select: vi.fn(),
      eq: vi.fn(),
      order: vi.fn(),
      range: vi.fn(),
    };
    chain.select.mockReturnValue(chain);
    chain.eq.mockReturnValue(chain);
    chain.order.mockReturnValue(chain);
    chain.range
      .mockResolvedValueOnce({ data: [], error: null })
      .mockResolvedValueOnce({
        data: Array.from({ length: 1000 }, (_, i) => ({
          id: String(i),
          person_id: "a",
          relation_id: null,
          event_date: "1950",
        })),
        error: null,
      })
      .mockResolvedValueOnce({
        data: [
          { id: "1000", person_id: "a", relation_id: null, event_date: "1950" },
        ],
        error: null,
      });
    expect(
      await loadDivorces(
        { from: () => chain } as unknown as SupabaseClient,
        "tree",
        { persons: [person("a")], relations: [] },
      ),
    ).toHaveLength(1001);
    expect(chain.range).toHaveBeenLastCalledWith(1000, 1999);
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
