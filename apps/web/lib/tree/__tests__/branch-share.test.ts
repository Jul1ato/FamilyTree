import { test, expect } from "vitest";
import { resolveBranchShare, type ShareReader } from "../branch-share";

// The code is the only credential a share-link visitor presents, so the
// interesting cases are all the ways it can fail to be one.

const VALID = "a".repeat(64);

const ROW = {
  id: "share-1",
  tree_id: "tree-1",
  root_person_id: "person-1",
  gens_down: 4,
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

test("a live code resolves to its branch", async () => {
  const share = await resolveBranchShare(reader(ROW), VALID);
  expect(share).toEqual({
    id: "share-1",
    treeId: "tree-1",
    rootPersonId: "person-1",
    gensDown: 4,
    createdAt: "2026-08-08T10:00:00Z",
  });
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
