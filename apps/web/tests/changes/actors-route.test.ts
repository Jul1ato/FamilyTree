// GET /api/trees/[treeId]/changes/actors — the History toolbar's actor
// list and header stats, moved off the page's own server render (see
// ChangesOverview.tsx) so it fires once per tree instead of once per
// filter navigation. These pin: a malformed tree id never reaches the
// database, a signed-out caller gets 401 JSON rather than a redirect
// (fetch() would follow a redirect and read it as success), a
// membership RLS failure maps to 403, and a rate-limited caller gets a
// 429 with Retry-After.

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
  changeActorsRateLimit: { limit },
}));

const TREE = "11111111-1111-1111-1111-111111111111";
const USER = "22222222-2222-2222-2222-222222222222";

function req() {
  return { params: Promise.resolve({ treeId: TREE }) };
}

beforeEach(() => {
  vi.clearAllMocks();
  getSession.mockResolvedValue({ data: { session: { user: { id: USER } } } });
  limit.mockResolvedValue({ success: true });
});

describe("GET /api/trees/[treeId]/changes/actors", () => {
  it("rejects a malformed tree id without touching the database", async () => {
    const { GET } = await import("@/app/api/trees/[treeId]/changes/actors/route");
    const res = await GET({} as never, { params: Promise.resolve({ treeId: "not-a-uuid" }) });
    expect(res.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("answers 401 JSON rather than a redirect for a signed-out caller", async () => {
    getSession.mockResolvedValue({ data: { session: null } });
    const { GET } = await import("@/app/api/trees/[treeId]/changes/actors/route");
    const res = await GET({} as never, req());
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error).toBe("not_signed_in");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("rate-limits per user and sets Retry-After", async () => {
    limit.mockResolvedValue({ success: false });
    const { GET } = await import("@/app/api/trees/[treeId]/changes/actors/route");
    const res = await GET({} as never, req());
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("60");
    expect(limit).toHaveBeenCalledWith(USER);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("maps a membership RLS failure to 403, not a generic 500", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "denied" } });
    const { GET } = await import("@/app/api/trees/[treeId]/changes/actors/route");
    const res = await GET({} as never, req());
    expect(res.status).toBe(403);
  });

  it("reports any other database error as unknown, not the raw message", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "08006", message: "connection lost" } });
    const { GET } = await import("@/app/api/trees/[treeId]/changes/actors/route");
    const res = await GET({} as never, req());
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error).toBe("unknown");
  });

  it("returns the actor rows, calling the RPC with exactly the tree id", async () => {
    const actors = [
      { actor_id: USER, actor_name: "Tjeerd", change_count: 4, last_at: "2026-08-20T10:00:00Z" },
    ];
    rpc.mockResolvedValue({ data: actors, error: null });
    const { GET } = await import("@/app/api/trees/[treeId]/changes/actors/route");
    const res = await GET({} as never, req());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ actors });
    expect(rpc).toHaveBeenCalledWith("list_tree_change_actors", { p_tree_id: TREE });
  });

  it("returns an empty list rather than null when the RPC has nothing to say", async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    const { GET } = await import("@/app/api/trees/[treeId]/changes/actors/route");
    const res = await GET({} as never, req());
    const body = await res.json();
    expect(body).toEqual({ actors: [] });
  });
});
