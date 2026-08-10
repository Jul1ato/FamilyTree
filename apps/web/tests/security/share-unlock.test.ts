import { describe, it, expect, vi, beforeEach } from "vitest";
import { hashSharePassword } from "@/lib/tree/share-password";

// /api/share/[code]/unlock — the password check for a protected
// view-link. rejectCrossSite and readJsonCapped are the real
// implementations here (already covered on their own in csrf.test.ts):
// what's worth testing at this layer is that THIS route wires them up,
// alongside the uniform-404 contract shared with every other share
// route (an unknown code and a passwordless share both answer 404) and
// that a correct password actually sets a working cookie.

const resolveBranchShare = vi.fn();
const unlockLimit = vi.fn();
const ipLimit = vi.fn();

vi.mock("@/lib/supabase/service", () => ({ serviceSupabase: () => ({}) }));
vi.mock("@/lib/tree/branch-share", () => ({ resolveBranchShare }));
vi.mock("@/lib/ratelimit", () => ({
  shareUnlockRateLimit: { limit: unlockLimit },
  limitByIp: ipLimit,
}));

const CODE = "c".repeat(64);

function baseShare(overrides: Record<string, unknown> = {}) {
  return {
    id: "share-1",
    treeId: "tree-1",
    rootPersonId: "root-1",
    mode: "branch",
    gensUp: 6,
    gensDown: 6,
    showNotes: false,
    showPhotos: true,
    hideLiving: false,
    yearOnlyDates: false,
    expiresAt: null,
    passwordHash: null as string | null,
    createdAt: "2026-08-08T10:00:00Z",
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  ipLimit.mockResolvedValue({ success: true });
  resolveBranchShare.mockResolvedValue(baseShare());
});

async function call(
  code: string,
  body: unknown,
  headers: Record<string, string> = {}
) {
  const { POST } = await import("@/app/api/share/[code]/unlock/route");
  const { NextRequest } = await import("next/server");
  const req = new NextRequest(`https://example.test/api/share/${code}/unlock`, {
    method: "POST",
    headers: { host: "example.test", "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  return POST(req as never, { params: Promise.resolve({ code }) });
}

describe("cross-site protection", () => {
  it("403s a cross-site request before touching the rate limiter", async () => {
    const res = await call(CODE, { password: "hunter2" }, { "sec-fetch-site": "cross-site" });
    expect(res.status).toBe(403);
    expect(ipLimit).not.toHaveBeenCalled();
  });
});

describe("rate limiting", () => {
  it("429s per IP before resolving the share", async () => {
    ipLimit.mockResolvedValue({ success: false });
    const res = await call(CODE, { password: "hunter2" });
    expect(res.status).toBe(429);
    expect(resolveBranchShare).not.toHaveBeenCalled();
  });
});

describe("input validation", () => {
  it("400s a missing password before resolving the share", async () => {
    const res = await call(CODE, {});
    expect(res.status).toBe(400);
    expect(resolveBranchShare).not.toHaveBeenCalled();
  });

  it("400s an empty-string password", async () => {
    const res = await call(CODE, { password: "" });
    expect(res.status).toBe(400);
  });
});

describe("uniform 404s", () => {
  it("404s an unknown or revoked code", async () => {
    resolveBranchShare.mockResolvedValue(null);
    const res = await call(CODE, { password: "hunter2" });
    expect(res.status).toBe(404);
  });

  it("404s a share with no password set — there is nothing to unlock", async () => {
    resolveBranchShare.mockResolvedValue(baseShare({ passwordHash: null }));
    const res = await call(CODE, { password: "hunter2" });
    expect(res.status).toBe(404);
  });
});

describe("password check", () => {
  it("403s the wrong password", async () => {
    const hash = hashSharePassword("hunter2");
    resolveBranchShare.mockResolvedValue(baseShare({ passwordHash: hash }));
    const res = await call(CODE, { password: "wrong" });
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error).toBe("wrong_password");
  });

  it("200s the right password and sets a working unlock cookie", async () => {
    const hash = hashSharePassword("hunter2");
    resolveBranchShare.mockResolvedValue(baseShare({ passwordHash: hash }));
    const res = await call(CODE, { password: "hunter2" });
    expect(res.status).toBe(200);

    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain(`swp_${CODE.slice(0, 16)}=`);
    expect(setCookie.toLowerCase()).toContain("httponly");
    expect(setCookie.toLowerCase()).toContain("samesite=lax");
    expect(setCookie.toLowerCase()).toContain("max-age=");
  });
});
