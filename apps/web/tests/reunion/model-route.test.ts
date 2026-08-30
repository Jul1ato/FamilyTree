// GET /api/models/{treeId}/{personId}/{file} — the 3D-head bucket's read
// path (0078). The person_models ROW is the authorization: it is looked
// up through the user client, so RLS (member + person visible) decides
// existence, and only a 'ready' row earns a signed URL. What's worth
// pinning: malformed paths never reach storage, a missing or non-ready
// row 404s, and membership is checked before anything else answers.

import { describe, it, expect, vi, beforeEach } from "vitest";

const getSession = vi.fn();
const createSignedUrl = vi.fn();
const rowLookup = vi.fn();
const isTreeMember = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    auth: { getSession },
    // The route's real chain is .select().eq("tree_id",…).or(storage_path
    // OR preview_path).maybeSingle() — .or() replaced a second .eq() when
    // the proxy grew preview support, so both must resolve to the same
    // chain for old and new callers of this mock to keep working.
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({ maybeSingle: rowLookup }),
          or: () => ({ maybeSingle: rowLookup }),
        }),
      }),
    }),
  }),
}));
vi.mock("@/lib/supabase/ensure-session", () => ({
  ensureFreshSession: vi.fn(async () => {}),
}));
vi.mock("@/lib/supabase/service", () => ({
  serviceSupabase: () => ({
    storage: { from: () => ({ createSignedUrl }) },
  }),
}));
vi.mock("@/lib/auth/member-gate", () => ({
  isTreeMember: (...args: unknown[]) => isTreeMember(...args),
}));

const VIEWER = "11111111-1111-1111-1111-111111111111";
const TREE = "33333333-3333-3333-3333-333333333333";
const PERSON = "55555555-5555-5555-5555-555555555555";
const FILE = "model-1756400000.zip";

function params(path: string[]) {
  return { params: Promise.resolve({ path }) };
}

async function route() {
  return (await import("@/app/api/models/[...path]/route")).GET;
}

beforeEach(() => {
  vi.clearAllMocks();
  getSession.mockResolvedValue({ data: { session: { user: { id: VIEWER } } } });
  isTreeMember.mockResolvedValue(true);
  rowLookup.mockResolvedValue({ data: { id: "m1", status: "ready" } });
  createSignedUrl.mockResolvedValue({
    data: { signedUrl: "https://storage.example/signed-model" },
    error: null,
  });
});

describe("GET person model", () => {
  it("rejects a malformed path before touching storage", async () => {
    const GET = await route();
    for (const path of [
      ["nope", PERSON, FILE],
      [TREE, PERSON],
      [TREE, PERSON, FILE, "extra"],
      [TREE, PERSON, "../escape"],
    ]) {
      const res = await GET({} as never, params(path));
      expect(res.status).toBe(400);
    }
    expect(createSignedUrl).not.toHaveBeenCalled();
  });

  it("401s a signed-out caller", async () => {
    getSession.mockResolvedValue({ data: { session: null } });
    const GET = await route();
    const res = await GET({} as never, params([TREE, PERSON, FILE]));
    expect(res.status).toBe(401);
    expect(createSignedUrl).not.toHaveBeenCalled();
  });

  it("404s a non-member without revealing anything", async () => {
    isTreeMember.mockResolvedValue(false);
    const GET = await route();
    const res = await GET({} as never, params([TREE, PERSON, FILE]));
    expect(res.status).toBe(404);
    expect(rowLookup).not.toHaveBeenCalled();
    expect(createSignedUrl).not.toHaveBeenCalled();
  });

  it("404s when RLS shows no row (hidden person, no model)", async () => {
    rowLookup.mockResolvedValue({ data: null });
    const GET = await route();
    const res = await GET({} as never, params([TREE, PERSON, FILE]));
    expect(res.status).toBe(404);
    expect(createSignedUrl).not.toHaveBeenCalled();
  });

  it("404s a row that exists but is not ready", async () => {
    rowLookup.mockResolvedValue({ data: { id: "m1", status: "processing" } });
    const GET = await route();
    const res = await GET({} as never, params([TREE, PERSON, FILE]));
    expect(res.status).toBe(404);
    expect(createSignedUrl).not.toHaveBeenCalled();
  });

  it("302s a member to the signed URL and caches privately", async () => {
    const GET = await route();
    const res = await GET({} as never, params([TREE, PERSON, FILE]));
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(
      "https://storage.example/signed-model"
    );
    expect(res.headers.get("cache-control")).toContain("private");
    expect(createSignedUrl).toHaveBeenCalledWith(
      `${TREE}/${PERSON}/${FILE}`,
      3600
    );
  });

  it("302s a preview PNG whose path lives in preview_path, not storage_path", async () => {
    const PREVIEW_FILE = "preview-1756400000.png";
    // The row's storage_path is the ZIP; the requested path matches
    // preview_path instead — the .or() branch this proxy grew to serve
    // both objects of one row through the same lookup.
    rowLookup.mockResolvedValue({
      data: { id: "m1", status: "ready" },
    });
    createSignedUrl.mockResolvedValue({
      data: { signedUrl: "https://storage.example/signed-preview" },
      error: null,
    });
    const GET = await route();
    const res = await GET({} as never, params([TREE, PERSON, PREVIEW_FILE]));
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(
      "https://storage.example/signed-preview"
    );
    expect(createSignedUrl).toHaveBeenCalledWith(
      `${TREE}/${PERSON}/${PREVIEW_FILE}`,
      3600
    );
  });
});
