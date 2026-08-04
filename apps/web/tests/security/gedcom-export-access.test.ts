import { describe, it, expect, vi, beforeEach } from "vitest";

// The export route's gate.
//
// A full-tree .ged is the most complete extraction this app can produce,
// so the order of these checks is the security property, not an
// implementation detail:
//
//   session → rate limit → FRESH 2FA → entitlement
//
// 2FA comes BEFORE entitlement on purpose. Its answer depends only on
// session state, never on the tree, so a stale session gets the same
// challenge whether the tree exists or not — which means the check cannot
// be used to probe for tree ids. Putting entitlement first would turn the
// 404 into an oracle for anyone holding a session.

const getSession = vi.fn();
const rpc = vi.fn();
const requireMfaStepUp = vi.fn();
const exportLimit = vi.fn();
const ipLimit = vi.fn();
const recordAuthEvent = vi.fn();
const readTreeForExport = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({ auth: { getSession }, rpc, from: () => ({}) }),
}));
vi.mock("@/lib/supabase/ensure-session", () => ({ ensureFreshSession: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ serviceSupabase: () => ({ from: () => ({}) }) }));
vi.mock("@/lib/auth/mfa-stepup", () => ({ requireMfaStepUp }));
vi.mock("@/lib/ratelimit", () => ({
  exportRateLimit: { limit: exportLimit },
  limitByIp: ipLimit,
}));
vi.mock("@/lib/audit/auth-events", () => ({ recordAuthEvent }));
vi.mock("@/lib/export/gedcom-read", () => ({ readTreeForExport }));
vi.mock("@/lib/logger", () => ({ default: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));

const TREE = "11111111-2222-3333-4444-555555555555";

async function callExport(treeId = TREE) {
  const { GET } = await import("@/app/api/trees/[treeId]/export/route");
  const { NextRequest } = await import("next/server");
  // A real NextRequest, not a bare Request: the route resolves its
  // redirects against `nextUrl`, so a plain Request would fail on a code
  // path that works fine in production.
  const req = new NextRequest(`https://example.test/api/trees/${treeId}/export`, {
    headers: { "user-agent": "test" },
  });
  return GET(req as never, { params: Promise.resolve({ treeId }) });
}

/** The happy path's dependencies, so each test only overrides what it tests. */
function allowEverything() {
  getSession.mockResolvedValue({
    data: { session: { user: { id: "user-1", email: "owner@example.test" } } },
  });
  exportLimit.mockResolvedValue({ success: true });
  ipLimit.mockResolvedValue({ success: true });
  requireMfaStepUp.mockResolvedValue({ ok: true });
  rpc.mockResolvedValue({ data: true, error: null });
  readTreeForExport.mockResolvedValue({
    tree: { id: TREE, name: "De Groot family" },
    persons: [
      {
        id: "p1",
        source_id: 1,
        name: "Jan Rozen",
        first_name: "Jan",
        middle_name: "",
        surname: "Rozen",
        nickname: "",
        gender: "M",
        birth_date: "1890-01-12",
        birth_date_raw: "12 JAN 1890",
        birth_place_id: null,
        death_date: null,
        death_date_raw: null,
        death_place_id: null,
        alive: null,
        notes: "",
        hidden: false,
      },
    ],
    relations: [],
    events: [],
    sources: [],
    personSources: [],
    places: [],
    fragments: [],
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  allowEverything();
});

describe("input validation", () => {
  it("rejects a malformed tree id with 400, before touching the database", async () => {
    const res = await callExport("not-a-uuid");
    expect(res.status).toBe(400);
    expect(getSession).not.toHaveBeenCalled();
  });
});

describe("gate order", () => {
  it("redirects a signed-out caller to login rather than answering 401", async () => {
    // The download opens in a new tab; a JSON 401 would be a dead end.
    getSession.mockResolvedValue({ data: { session: null } });
    const res = await callExport();
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toContain("/login?next=");
    expect(res.headers.get("location")).toContain(encodeURIComponent(`/api/trees/${TREE}/export`));
    expect(requireMfaStepUp).not.toHaveBeenCalled();
  });

  it("rate limits per user, before doing any work", async () => {
    exportLimit.mockResolvedValue({ success: false });
    const res = await callExport();
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBeTruthy();
    expect(requireMfaStepUp).not.toHaveBeenCalled();
    expect(readTreeForExport).not.toHaveBeenCalled();
  });

  it("rate limits per IP as well", async () => {
    ipLimit.mockResolvedValue({ success: false });
    expect((await callExport()).status).toBe(429);
  });

  it("demands a FRESH second factor", async () => {
    await callExport();
    expect(requireMfaStepUp).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ fresh: true })
    );
  });

  it("checks 2FA BEFORE entitlement, so the challenge is not an oracle", async () => {
    requireMfaStepUp.mockResolvedValue({ ok: false, redirectTo: "/login/mfa?force=1" });
    const res = await callExport();
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toContain("/login/mfa");
    // The entitlement check never ran, so the response is identical for a
    // tree that exists and one that does not.
    expect(rpc).not.toHaveBeenCalled();
    expect(readTreeForExport).not.toHaveBeenCalled();
  });

  it("403s when the 2FA lookup itself failed — a loop is worse than a refusal", async () => {
    requireMfaStepUp.mockResolvedValue({ ok: false });
    expect((await callExport()).status).toBe(403);
  });
});

describe("entitlement", () => {
  it("asks the same predicate the medical policies use", async () => {
    await callExport();
    expect(rpc).toHaveBeenCalledWith("can_manage_privacy", { t: TREE });
  });

  it("gives a uniform 404 to anyone not entitled", async () => {
    for (const answer of [
      { data: false, error: null },
      { data: null, error: null },
      { data: null, error: { message: "boom" } },
    ]) {
      vi.clearAllMocks();
      allowEverything();
      rpc.mockResolvedValue(answer);
      const res = await callExport();
      expect(res.status).toBe(404);
      expect(readTreeForExport).not.toHaveBeenCalled();
    }
  });

  it("never reads the tree when the gate says no", async () => {
    rpc.mockResolvedValue({ data: false, error: null });
    await callExport();
    expect(readTreeForExport).not.toHaveBeenCalled();
    expect(recordAuthEvent).not.toHaveBeenCalled();
  });
});

describe("the response itself", () => {
  it("is a download, not something the browser renders on our origin", async () => {
    const res = await callExport();
    expect(res.status).toBe(200);
    const disposition = res.headers.get("content-disposition")!;
    expect(disposition.startsWith("attachment;")).toBe(true);
    expect(disposition).not.toContain("inline");
  });

  it("names the file after the tree", async () => {
    const res = await callExport();
    expect(res.headers.get("content-disposition")).toContain("de-groot-family-");
    expect(res.headers.get("content-disposition")).toContain(".ged");
  });

  it("sets nosniff and refuses to be cached anywhere", async () => {
    const res = await callExport();
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    const cache = res.headers.get("cache-control")!;
    expect(cache).toContain("private");
    expect(cache).toContain("no-store");
  });

  it("declares its content type and encoding", async () => {
    const res = await callExport();
    expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(res.headers.get("content-encoding")).toBe("gzip");
  });

  it("gzips a body that really is the GEDCOM file", async () => {
    const { gunzipSync } = await import("node:zlib");
    const res = await callExport();
    const text = gunzipSync(Buffer.from(await res.arrayBuffer())).toString("utf8");
    expect(text.startsWith("0 HEAD")).toBe(true);
    expect(text.trimEnd().endsWith("0 TRLR")).toBe(true);
    expect(text).toContain("Jan /Rozen/");
    expect(text).toContain("2 DATE 12 JAN 1890");
  });

  it("audits every successful export", async () => {
    await callExport();
    expect(recordAuthEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "tree_export",
        userId: "user-1",
        treeId: TREE,
        metadata: expect.objectContaining({ persons: 1 }),
      })
    );
  });

  it("500s without leaking why when the read fails", async () => {
    readTreeForExport.mockRejectedValue(new Error("relation \"persons\" does not exist"));
    const res = await callExport();
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("does not exist");
    expect(recordAuthEvent).not.toHaveBeenCalled();
  });
});
