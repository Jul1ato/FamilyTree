// GET /api/member-avatars/{userId}/{file} — the private bucket's read
// path. The share-a-tree check IS the authorization here, so it is the
// thing worth pinning: a signed-in stranger must not be able to pull a
// member's face out of a family they have nothing to do with, and a
// malformed path must never reach storage.

import { describe, it, expect, vi, beforeEach } from "vitest";

const getSession = vi.fn();
const createSignedUrl = vi.fn();
const membershipsSelect = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({ auth: { getSession } }),
}));
vi.mock("@/lib/supabase/ensure-session", () => ({
  ensureFreshSession: vi.fn(async () => {}),
}));
vi.mock("@/lib/supabase/service", () => ({
  serviceSupabase: () => ({
    storage: { from: () => ({ createSignedUrl }) },
    from: () => ({ select: () => ({ eq: membershipsSelect }) }),
  }),
}));

const VIEWER = "11111111-1111-1111-1111-111111111111";
const OWNER = "22222222-2222-2222-2222-222222222222";
const TREE = "33333333-3333-3333-3333-333333333333";
const OTHER_TREE = "44444444-4444-4444-4444-444444444444";

function params(path: string[]) {
  return { params: Promise.resolve({ path }) };
}

async function route() {
  return (await import("@/app/api/member-avatars/[...path]/route")).GET;
}

/** Membership rows come back per user_id, in call order: viewer, owner. */
function shareTrees(viewerTrees: string[], ownerTrees: string[]) {
  membershipsSelect
    .mockResolvedValueOnce({ data: viewerTrees.map((tree_id) => ({ tree_id })) })
    .mockResolvedValueOnce({ data: ownerTrees.map((tree_id) => ({ tree_id })) });
}

beforeEach(() => {
  vi.clearAllMocks();
  getSession.mockResolvedValue({ data: { session: { user: { id: VIEWER } } } });
  createSignedUrl.mockResolvedValue({
    data: { signedUrl: "https://storage.example/signed" },
    error: null,
  });
});

describe("GET member avatar", () => {
  it("rejects a malformed path before touching storage", async () => {
    const GET = await route();
    for (const path of [["nope", "a.jpg"], [OWNER], [OWNER, "a.jpg", "extra"], [OWNER, "../x"]]) {
      const res = await GET({} as never, params(path));
      expect(res.status).toBe(400);
    }
    expect(createSignedUrl).not.toHaveBeenCalled();
  });

  it("401s a signed-out caller", async () => {
    getSession.mockResolvedValue({ data: { session: null } });
    const GET = await route();
    const res = await GET({} as never, params([OWNER, "avatar-1.jpg"]));
    expect(res.status).toBe(401);
    expect(createSignedUrl).not.toHaveBeenCalled();
  });

  it("serves the photo to someone who shares a tree", async () => {
    shareTrees([TREE, OTHER_TREE], [TREE]);
    const GET = await route();
    const res = await GET({} as never, params([OWNER, "avatar-1.jpg"]));
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("https://storage.example/signed");
    expect(createSignedUrl).toHaveBeenCalledWith(`${OWNER}/avatar-1.jpg`, 3600);
  });

  // The actual boundary: signed in, but a stranger to this family.
  it("404s a signed-in stranger who shares no tree", async () => {
    shareTrees([OTHER_TREE], [TREE]);
    const GET = await route();
    const res = await GET({} as never, params([OWNER, "avatar-1.jpg"]));
    // 404 rather than 403 — whether this person exists is not something
    // a stranger gets to learn from a status code.
    expect(res.status).toBe(404);
    expect(createSignedUrl).not.toHaveBeenCalled();
  });

  it("always serves you your own photo without a membership lookup", async () => {
    const GET = await route();
    const res = await GET({} as never, params([VIEWER, "avatar-1.jpg"]));
    expect(res.status).toBe(302);
    expect(membershipsSelect).not.toHaveBeenCalled();
  });

  it("404s when the object is gone from the bucket", async () => {
    shareTrees([TREE], [TREE]);
    createSignedUrl.mockResolvedValue({ data: null, error: { message: "not found" } });
    const GET = await route();
    const res = await GET({} as never, params([OWNER, "avatar-1.jpg"]));
    expect(res.status).toBe(404);
  });

  it("caches the redirect for less than the signed URL's own lifetime", async () => {
    shareTrees([TREE], [TREE]);
    const GET = await route();
    const res = await GET({} as never, params([OWNER, "avatar-1.jpg"]));
    const cache = res.headers.get("Cache-Control") ?? "";
    expect(cache).toContain("private");
    const maxAge = Number(/max-age=(\d+)/.exec(cache)?.[1] ?? 0);
    expect(maxAge).toBeGreaterThan(0);
    expect(maxAge).toBeLessThan(3600);
  });
});
