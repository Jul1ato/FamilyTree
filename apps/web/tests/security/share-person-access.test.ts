import { describe, it, expect, vi, beforeEach } from "vitest";

// /api/share/[code]/person/[personId] — the notes lazy-loader for a
// share link. Every failure mode here must answer 404 indistinguishably:
// a revoked link, a share with notes off, and a person outside the
// shared scope are all "nothing to see", never a more specific error
// that would let a visitor probe the tree with guessed UUIDs.

import { hashSharePassword, shareUnlockCookieValue, shareUnlockCookieName } from "@/lib/tree/share-password";

const resolveBranchShare = vi.fn();
const fetchRawPayload = vi.fn();
const personLimit = vi.fn();
const ipLimit = vi.fn();
const personsFrom = vi.fn();

vi.mock("@/lib/supabase/service", () => ({
  serviceSupabase: () => ({ from: personsFrom }),
}));
vi.mock("@/lib/tree/branch-share", () => ({ resolveBranchShare }));
vi.mock("@/lib/tree/fetch", () => ({ fetchRawPayload }));
vi.mock("@/lib/ratelimit", () => ({
  sharePersonRateLimit: { limit: personLimit },
  limitByIp: ipLimit,
}));

const TREE = "11111111-1111-1111-1111-111111111111";
const ROOT = "22222222-2222-2222-2222-222222222222";
const CHILD = "33333333-3333-3333-3333-333333333333";
const OUTSIDER = "44444444-4444-4444-4444-444444444444";
const CODE = "c".repeat(64);

const PAYLOAD = {
  persons: [
    { id: ROOT, name: "Root", surname: "", alive: null, birth: null, death: null, deathPlace: null },
    { id: CHILD, name: "Child", surname: "", alive: null, birth: null, death: null, deathPlace: null },
    { id: OUTSIDER, name: "Outsider", surname: "", alive: null, birth: null, death: null, deathPlace: null },
  ],
  // parent_child tuples are [child, parent, kind] — CHILD is ROOT's child.
  relations: [[CHILD, ROOT, 3, null, null, null, null, null]],
};

function baseShare(overrides: Record<string, unknown> = {}) {
  return {
    id: "share-1",
    treeId: TREE,
    rootPersonId: ROOT,
    mode: "branch",
    gensUp: 6,
    gensDown: 6,
    showNotes: true,
    showPhotos: true,
    hideLiving: false,
    yearOnlyDates: false,
    expiresAt: null,
    passwordHash: null,
    createdAt: "2026-08-08T10:00:00Z",
    ...overrides,
  };
}

function allowEverything() {
  ipLimit.mockResolvedValue({ success: true });
  resolveBranchShare.mockResolvedValue(baseShare());
  fetchRawPayload.mockResolvedValue(PAYLOAD);
  personsFrom.mockImplementation(() => ({
    select: () => ({
      eq: () => ({
        maybeSingle: async () => ({ data: { id: CHILD, notes: "hello" }, error: null }),
      }),
    }),
  }));
}

beforeEach(() => {
  vi.clearAllMocks();
  allowEverything();
});

async function call(code: string, personId: string, cookie?: string) {
  const { GET } = await import("@/app/api/share/[code]/person/[personId]/route");
  const { NextRequest } = await import("next/server");
  const req = new NextRequest(
    `https://example.test/api/share/${code}/person/${personId}`,
    cookie ? { headers: { cookie } } : undefined
  );
  return GET(req as never, { params: Promise.resolve({ code, personId }) });
}

describe("input validation", () => {
  it("400s a non-UUID person id before touching anything", async () => {
    const res = await call(CODE, "not-a-uuid");
    expect(res.status).toBe(400);
    expect(resolveBranchShare).not.toHaveBeenCalled();
  });
});

describe("rate limiting", () => {
  it("429s per IP before resolving the share", async () => {
    ipLimit.mockResolvedValue({ success: false });
    const res = await call(CODE, CHILD);
    expect(res.status).toBe(429);
    expect(resolveBranchShare).not.toHaveBeenCalled();
  });
});

describe("uniform 404s", () => {
  it("404s a revoked or unknown code", async () => {
    resolveBranchShare.mockResolvedValue(null);
    const res = await call(CODE, CHILD);
    expect(res.status).toBe(404);
  });

  it("404s when the share has notes turned off", async () => {
    resolveBranchShare.mockResolvedValue(baseShare({ showNotes: false }));
    const res = await call(CODE, CHILD);
    expect(res.status).toBe(404);
    expect(fetchRawPayload).not.toHaveBeenCalled();
  });

  it("404s a person outside the share's scope, even with a valid UUID", async () => {
    resolveBranchShare.mockResolvedValue(baseShare({ mode: "branch", gensDown: 6 }));
    const res = await call(CODE, OUTSIDER);
    expect(res.status).toBe(404);
    expect(personsFrom).not.toHaveBeenCalled();
  });

  it("404s if the root itself has vanished from the payload", async () => {
    fetchRawPayload.mockResolvedValue({ persons: [], relations: [] });
    const res = await call(CODE, CHILD);
    expect(res.status).toBe(404);
  });
});

describe("the happy path", () => {
  it("returns notes with raw dates forced null, the drawer-compatible shape", async () => {
    const res = await call(CODE, CHILD);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      id: CHILD,
      notes: "hello",
      birthDateRaw: null,
      deathDateRaw: null,
    });
  });

  it("never caches", async () => {
    const res = await call(CODE, CHILD);
    expect(res.headers.get("cache-control")).toContain("no-store");
  });
});

describe("password-protected shares", () => {
  it("404s with no unlock cookie at all", async () => {
    const hash = hashSharePassword("hunter2");
    resolveBranchShare.mockResolvedValue(baseShare({ passwordHash: hash }));
    const res = await call(CODE, CHILD);
    expect(res.status).toBe(404);
    expect(fetchRawPayload).not.toHaveBeenCalled();
  });

  it("404s with a wrong or forged cookie", async () => {
    const hash = hashSharePassword("hunter2");
    resolveBranchShare.mockResolvedValue(baseShare({ passwordHash: hash }));
    const res = await call(CODE, CHILD, `${shareUnlockCookieName(CODE)}=not-the-right-value`);
    expect(res.status).toBe(404);
  });

  it("404s with the right cookie for the WRONG code — cookies are per-code", async () => {
    const hash = hashSharePassword("hunter2");
    resolveBranchShare.mockResolvedValue(baseShare({ passwordHash: hash }));
    const otherCode = "d".repeat(64);
    const cookieForOtherCode = shareUnlockCookieValue(hash, otherCode);
    const res = await call(CODE, CHILD, `${shareUnlockCookieName(CODE)}=${cookieForOtherCode}`);
    expect(res.status).toBe(404);
  });

  it("200s with the right unlock cookie", async () => {
    const hash = hashSharePassword("hunter2");
    resolveBranchShare.mockResolvedValue(baseShare({ passwordHash: hash }));
    const cookie = shareUnlockCookieValue(hash, CODE);
    const res = await call(CODE, CHILD, `${shareUnlockCookieName(CODE)}=${cookie}`);
    expect(res.status).toBe(200);
  });
});

describe("hideLiving shares", () => {
  it("404s a living person even though notes are on", async () => {
    resolveBranchShare.mockResolvedValue(baseShare({ hideLiving: true }));
    fetchRawPayload.mockResolvedValue({
      persons: [
        { id: ROOT, name: "Root", surname: "", alive: null, birth: null, death: null, deathPlace: null },
        {
          id: CHILD,
          name: "Child",
          surname: "",
          alive: true,
          birth: "1990-01-01",
          death: null,
          deathPlace: null,
        },
      ],
      relations: PAYLOAD.relations,
    });
    const res = await call(CODE, CHILD);
    expect(res.status).toBe(404);
    expect(personsFrom).not.toHaveBeenCalled();
  });

  it("200s a person who is not living", async () => {
    resolveBranchShare.mockResolvedValue(baseShare({ hideLiving: true }));
    fetchRawPayload.mockResolvedValue({
      persons: [
        { id: ROOT, name: "Root", surname: "", alive: null, birth: null, death: null, deathPlace: null },
        {
          id: CHILD,
          name: "Child",
          surname: "",
          alive: false,
          birth: "1900-01-01",
          death: "1970-01-01",
          deathPlace: null,
        },
      ],
      relations: PAYLOAD.relations,
    });
    const res = await call(CODE, CHILD);
    expect(res.status).toBe(200);
  });

  it("hideLiving:false (the default) never 404s for living-ness", async () => {
    resolveBranchShare.mockResolvedValue(baseShare({ hideLiving: false }));
    const res = await call(CODE, CHILD);
    expect(res.status).toBe(200);
  });
});
