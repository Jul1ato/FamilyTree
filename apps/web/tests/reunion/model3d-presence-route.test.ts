// GET /api/trees/[treeId]/ai/reunion/model3d?personId=… — the presence
// question, widened from the viewing tier's ready-only `url` to also
// report status/error/stale/previewUrl/updatedAt for the generation
// tier's drawer chip + polling.
//
// Answered entirely through the USER client so person_models' RLS
// (member + person visible) is the whole authority — same doctrine as
// the sibling proxy route in model-route.test.ts. isModelStale is the
// real implementation from @/lib/ai/model3d (not mocked), since the
// `stale` field's correctness is exactly what this route is trusted to
// report honestly.

import { describe, it, expect, vi, beforeEach } from "vitest";

const getSession = vi.fn();
const isTreeMember = vi.fn();
const rowLookup = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    auth: { getSession },
    from: () => ({
      select: () => ({
        eq: () => ({ eq: () => ({ maybeSingle: rowLookup }) }),
      }),
    }),
  }),
}));
vi.mock("@/lib/supabase/ensure-session", () => ({
  ensureFreshSession: vi.fn(async () => {}),
}));
vi.mock("@/lib/auth/member-gate", () => ({
  isTreeMember: (...args: unknown[]) => isTreeMember(...args),
}));

const VIEWER = "11111111-1111-1111-1111-111111111111";
const TREE = "33333333-3333-3333-3333-333333333333";
const PERSON = "55555555-5555-5555-5555-555555555555";

function request(treeId = TREE, personId = PERSON) {
  return {
    nextUrl: {
      searchParams: new URLSearchParams({ personId }),
    },
  } as unknown as import("next/server").NextRequest;
}

function params(treeId = TREE) {
  return { params: Promise.resolve({ treeId }) };
}

async function route() {
  return (await import("@/app/api/trees/[treeId]/ai/reunion/model3d/route")).GET;
}

beforeEach(() => {
  vi.clearAllMocks();
  getSession.mockResolvedValue({ data: { session: { user: { id: VIEWER } } } });
  isTreeMember.mockResolvedValue(true);
  rowLookup.mockResolvedValue({ data: null });
});

describe("GET model3d presence", () => {
  it("400s a malformed tree or person id before touching anything", async () => {
    const GET = await route();
    const res = await GET(request(), { params: Promise.resolve({ treeId: "nope" }) });
    expect(res.status).toBe(400);
    expect(rowLookup).not.toHaveBeenCalled();
  });

  it("401s a signed-out caller", async () => {
    getSession.mockResolvedValue({ data: { session: null } });
    const GET = await route();
    const res = await GET(request(), params());
    expect(res.status).toBe(401);
    expect(rowLookup).not.toHaveBeenCalled();
  });

  it("404s a non-member without revealing anything", async () => {
    isTreeMember.mockResolvedValue(false);
    const GET = await route();
    const res = await GET(request(), params());
    expect(res.status).toBe(404);
    expect(rowLookup).not.toHaveBeenCalled();
  });

  it("reports a database failure instead of pretending no model exists", async () => {
    rowLookup.mockResolvedValue({ data: null, error: { message: "database unavailable" } });
    const GET = await route();
    const res = await GET(request(), params());
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "query_failed" });
  });

  it("no row: none/null/not-stale", async () => {
    rowLookup.mockResolvedValue({ data: null });
    const GET = await route();
    const res = await GET(request(), params());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      url: null,
      status: "none",
      error: null,
      stale: false,
      previewUrl: null,
      updatedAt: null,
    });
  });

  it("a fresh queued row: queued, url null, not stale", async () => {
    const updatedAt = new Date().toISOString();
    rowLookup.mockResolvedValue({
      data: {
        status: "queued",
        storage_path: `${TREE}/${PERSON}/model-1700000000000.zip`,
        preview_path: null,
        error: null,
        updated_at: updatedAt,
      },
    });
    const GET = await route();
    const res = await GET(request(), params());
    expect(await res.json()).toEqual({
      url: null,
      status: "queued",
      error: null,
      stale: false,
      previewUrl: null,
      updatedAt,
    });
  });

  it("a stale queued row (updated 31+ minutes ago) reports stale:true", async () => {
    const updatedAt = new Date(Date.now() - 31 * 60_000).toISOString();
    rowLookup.mockResolvedValue({
      data: {
        status: "queued",
        storage_path: `${TREE}/${PERSON}/model-1700000000000.zip`,
        preview_path: null,
        error: null,
        updated_at: updatedAt,
      },
    });
    const GET = await route();
    const res = await GET(request(), params());
    const json = await res.json();
    expect(json.status).toBe("queued");
    expect(json.stale).toBe(true);
    expect(json.url).toBeNull();
  });

  it("a ready row with a preview returns both signed-path URLs", async () => {
    const updatedAt = new Date().toISOString();
    rowLookup.mockResolvedValue({
      data: {
        status: "ready",
        storage_path: `${TREE}/${PERSON}/model-1700000000000.zip`,
        preview_path: `${TREE}/${PERSON}/preview-1700000000000.png`,
        error: null,
        updated_at: updatedAt,
      },
    });
    const GET = await route();
    const res = await GET(request(), params());
    expect(await res.json()).toEqual({
      url: `/api/models/${TREE}/${PERSON}/model-1700000000000.zip`,
      status: "ready",
      error: null,
      stale: false,
      previewUrl: `/api/models/${TREE}/${PERSON}/preview-1700000000000.png`,
      updatedAt,
    });
  });

  it("a ready row without a preview omits previewUrl but still returns url", async () => {
    rowLookup.mockResolvedValue({
      data: {
        status: "ready",
        storage_path: `${TREE}/${PERSON}/model-1700000000000.zip`,
        preview_path: null,
        error: null,
        updated_at: new Date().toISOString(),
      },
    });
    const GET = await route();
    const res = await GET(request(), params());
    const json = await res.json();
    expect(json.url).toBe(`/api/models/${TREE}/${PERSON}/model-1700000000000.zip`);
    expect(json.previewUrl).toBeNull();
  });

  it("a failed row surfaces its error code and is never stale", async () => {
    rowLookup.mockResolvedValue({
      data: {
        status: "failed",
        storage_path: `${TREE}/${PERSON}/model-1700000000000.zip`,
        preview_path: null,
        error: "no_face",
        updated_at: new Date(Date.now() - 60 * 60_000).toISOString(),
      },
    });
    const GET = await route();
    const res = await GET(request(), params());
    const json = await res.json();
    expect(json.status).toBe("failed");
    expect(json.error).toBe("no_face");
    expect(json.stale).toBe(false);
    expect(json.url).toBeNull();
  });
});
