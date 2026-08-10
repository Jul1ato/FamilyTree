import { test, expect } from "vitest";
import { resolveBranchShare, resolveShareForPage, type ShareReader } from "../branch-share";

// The code is the only credential a share-link visitor presents, so the
// interesting cases are all the ways it can fail to be one.

const VALID = "a".repeat(64);

const ROW = {
  id: "share-1",
  tree_id: "tree-1",
  root_person_id: "person-1",
  gens_down: 4,
  mode: "extended",
  gens_up: 8,
  show_notes: true,
  show_photos: false,
  hide_living: true,
  year_only_dates: true,
  expires_at: null as string | null,
  password_hash: "saltHex:hashHex" as string | null,
  created_at: "2026-08-08T10:00:00Z",
  revoked_at: null as string | null,
};

// Records what the caller actually asked the database for, so the
// "never queried at all" assertions below can mean something.
function reader(
  data: unknown,
  error: unknown = null
): ShareReader & { queries: Array<{ col: string; val: string }> } {
  const queries: Array<{ col: string; val: string }> = [];
  return {
    queries,
    from: () => ({
      select: () => ({
        eq: (col: string, val: string) => {
          queries.push({ col, val });
          return { maybeSingle: async () => ({ data, error }) };
        },
      }),
    }),
  };
}

test("a live code resolves to its share, with the scope it was minted at", async () => {
  const share = await resolveBranchShare(reader(ROW), VALID);
  expect(share).toEqual({
    id: "share-1",
    treeId: "tree-1",
    rootPersonId: "person-1",
    gensDown: 4,
    mode: "extended",
    gensUp: 8,
    showNotes: true,
    showPhotos: false,
    hideLiving: true,
    yearOnlyDates: true,
    expiresAt: null,
    passwordHash: "saltHex:hashHex",
    createdAt: "2026-08-08T10:00:00Z",
  });
});

test("old rows default to branch/6/off/on/off/off/never/no-password — today's behavior, unchanged", async () => {
  const oldRow = {
    id: "share-1",
    tree_id: "tree-1",
    root_person_id: "person-1",
    gens_down: 6,
    mode: null as string | null,
    gens_up: null as number | null,
    show_notes: null as boolean | null,
    show_photos: null as boolean | null,
    hide_living: null as boolean | null,
    year_only_dates: null as boolean | null,
    expires_at: null as string | null,
    password_hash: null as string | null,
    created_at: "2026-08-08T10:00:00Z",
    revoked_at: null as string | null,
  };
  const share = await resolveBranchShare(reader(oldRow), VALID);
  expect(share).toMatchObject({
    mode: "branch",
    gensUp: 6,
    showNotes: false,
    showPhotos: true,
    hideLiving: false,
    yearOnlyDates: false,
    expiresAt: null,
    passwordHash: null,
  });
});

test("a bogus stored mode falls back to branch, the narrowest reading", async () => {
  const share = await resolveBranchShare(reader({ ...ROW, mode: "not-a-real-mode" }), VALID);
  expect(share?.mode).toBe("branch");
});

test("a revoked link is indistinguishable from one that never existed", async () => {
  const share = await resolveBranchShare(
    reader({ ...ROW, revoked_at: "2026-08-09T10:00:00Z" }),
    VALID
  );
  // Not "revoked", not an error message — null, the same answer a
  // fabricated code gets. Anything else confirms to whoever holds an old
  // link that it used to work.
  expect(share).toBeNull();
});

test("an unknown code resolves to nothing", async () => {
  expect(await resolveBranchShare(reader(null), VALID)).toBeNull();
});

test("a database error resolves to nothing, not to a share", async () => {
  const share = await resolveBranchShare(
    reader(ROW, { message: "boom" }),
    VALID
  );
  expect(share).toBeNull();
});

test("a code-shaped string is the only thing that reaches the database", async () => {
  for (const bad of [
    "",
    "short",
    "A".repeat(64), // uppercase — the codes we mint are lowercase hex
    "z".repeat(64), // not hex
    "a".repeat(63),
    "a".repeat(65),
    `${"a".repeat(63)}'`, // a quote, in case anything downstream interpolates
  ]) {
    const r = reader(ROW);
    expect(await resolveBranchShare(r, bad), bad).toBeNull();
    expect(r.queries, `${bad} reached the database`).toEqual([]);
  }
});

test("a missing depth falls back to the default rather than to zero", async () => {
  // Zero would render the root couple alone: a link that silently shows
  // almost nothing reads as a broken tree, not as a broken link.
  const share = await resolveBranchShare(
    reader({ ...ROW, gens_down: null }),
    VALID
  );
  expect(share?.gensDown).toBe(6);
});

test("resolveShareForPage tells a revoked link apart from an unknown one", async () => {
  const revoked = await resolveShareForPage(
    reader({ ...ROW, revoked_at: "2026-08-09T10:00:00Z" }),
    VALID
  );
  expect(revoked).toEqual({ state: "revoked" });

  const unknown = await resolveShareForPage(reader(null), VALID);
  expect(unknown).toEqual({ state: "unknown" });

  const malformed = await resolveShareForPage(reader(ROW), "not-a-code");
  expect(malformed).toEqual({ state: "unknown" });
});

test("resolveShareForPage returns the same share resolveBranchShare would", async () => {
  const resolution = await resolveShareForPage(reader(ROW), VALID);
  expect(resolution.state).toBe("ok");
  if (resolution.state === "ok") {
    expect(resolution.share.mode).toBe("extended");
  }
});

test("an expired link is indistinguishable from one that never existed", async () => {
  const share = await resolveBranchShare(
    reader({ ...ROW, expires_at: "2020-01-01T00:00:00Z" }),
    VALID
  );
  expect(share).toBeNull();
});

test("a not-yet-expired link keeps working", async () => {
  const farFuture = "2999-01-01T00:00:00Z";
  const share = await resolveBranchShare(reader({ ...ROW, expires_at: farFuture }), VALID);
  expect(share?.expiresAt).toBe(farFuture);
});

test("resolveShareForPage tells an expired link apart from revoked and unknown", async () => {
  const expired = await resolveShareForPage(
    reader({ ...ROW, expires_at: "2020-01-01T00:00:00Z" }),
    VALID
  );
  expect(expired).toEqual({ state: "expired" });
});

test("resolveShareForPage: a link that is both withdrawn and expired reads as revoked", async () => {
  // The owner's deliberate action (withdrawing) is the one that explains
  // the dead link, even though it also happens to have expired.
  const both = await resolveShareForPage(
    reader({
      ...ROW,
      expires_at: "2020-01-01T00:00:00Z",
      revoked_at: "2020-06-01T00:00:00Z",
    }),
    VALID
  );
  expect(both).toEqual({ state: "revoked" });
});
