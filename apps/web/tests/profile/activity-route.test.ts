// GET /api/trees/[treeId]/members/[userId]/activity — the per-day counts
// behind a member profile's contribution grid. Fetched from the client
// because only the browser knows the reader's timezone, which is what
// the `tz` parameter carries.
//
// These pin the same contract as the sibling actors route (a malformed
// id never reaches the database, a signed-out caller gets 401 JSON
// rather than a redirect fetch() would read as an empty year, an RLS
// refusal maps to 403, a rate-limited caller gets 429 + Retry-After)
// plus the one thing unique here: the timezone is attacker-shaped and is
// validated before it goes anywhere near SQL.

import { describe, it, expect, vi, beforeEach } from "vitest";

const rpc = vi.fn();
const getSession = vi.fn();
const limit = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    auth: { getSession },
    rpc,
  }),
}));
vi.mock("@/lib/supabase/ensure-session", () => ({
  ensureFreshSession: vi.fn(async () => {}),
}));
vi.mock("@/lib/ratelimit", () => ({
  memberActivityRateLimit: { limit },
}));

const TREE = "11111111-1111-1111-1111-111111111111";
const MEMBER = "33333333-3333-3333-3333-333333333333";
const USER = "22222222-2222-2222-2222-222222222222";

function request(query = "?tz=Europe/Amsterdam") {
  return { url: `https://app.stamboom.xyz/api/trees/${TREE}/members/${MEMBER}/activity${query}` };
}

function params(treeId = TREE, userId = MEMBER) {
  return { params: Promise.resolve({ treeId, userId }) };
}

async function route() {
  return (await import("@/app/api/trees/[treeId]/members/[userId]/activity/route")).GET;
}

beforeEach(() => {
  vi.clearAllMocks();
  getSession.mockResolvedValue({ data: { session: { user: { id: USER } } } });
  limit.mockResolvedValue({ success: true });
  rpc.mockResolvedValue({ data: [], error: null });
});

describe("GET member activity", () => {
  it("rejects a malformed tree or member id without touching the database", async () => {
    const GET = await route();
    expect((await GET(request() as never, params("nope"))).status).toBe(400);
    expect((await GET(request() as never, params(TREE, "nope"))).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("answers 401 JSON rather than a redirect for a signed-out caller", async () => {
    getSession.mockResolvedValue({ data: { session: null } });
    const GET = await route();
    const res = await GET(request() as never, params());
    expect(res.status).toBe(401);
    expect((await res.json()).error).toBe("not_signed_in");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("rate-limits per user and sets Retry-After", async () => {
    limit.mockResolvedValue({ success: false });
    const GET = await route();
    const res = await GET(request() as never, params());
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("60");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("maps the RPC's not-a-member error to 403", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "42501" } });
    const GET = await route();
    const res = await GET(request() as never, params());
    expect(res.status).toBe(403);
  });

  it("passes the timezone and actor through to the RPC", async () => {
    const GET = await route();
    await GET(request("?tz=Europe/Amsterdam") as never, params());
    expect(rpc).toHaveBeenCalledWith(
      "member_activity_days",
      expect.objectContaining({
        p_tree_id: TREE,
        p_actor: MEMBER,
        p_tz: "Europe/Amsterdam",
      })
    );
  });

  // The timezone is a query string: it must not be able to carry
  // anything shaped like SQL or a path into the function call.
  it("refuses a junk timezone before it reaches the database", async () => {
    const GET = await route();
    for (const tz of ["'; drop table change_log; --", "Europe/Amsterdam' or '1'='1", "a".repeat(80)]) {
      rpc.mockClear();
      const res = await GET(request(`?tz=${encodeURIComponent(tz)}`) as never, params());
      expect(res.status).toBe(400);
      expect(rpc).not.toHaveBeenCalled();
    }
  });

  it("defaults to UTC when no timezone is given", async () => {
    const GET = await route();
    await GET(request("") as never, params());
    expect(rpc).toHaveBeenCalledWith(
      "member_activity_days",
      expect.objectContaining({ p_tz: "UTC" })
    );
  });

  it("refuses an unparseable `from` instant", async () => {
    const GET = await route();
    const res = await GET(request("?tz=UTC&from=notadate") as never, params());
    expect(res.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("returns day buckets with numeric counts", async () => {
    rpc.mockResolvedValue({
      data: [{ day: "2026-08-27", change_count: "5" }],
      error: null,
    });
    const GET = await route();
    const res = await GET(request() as never, params());
    expect(res.status).toBe(200);
    // bigint arrives as a string from PostgREST; the grid does arithmetic
    // on it, so it must not stay one.
    expect(await res.json()).toEqual({ days: [{ day: "2026-08-27", count: 5 }] });
  });
});
