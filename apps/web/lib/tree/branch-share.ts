// Resolving a share code to the branch it names.
//
// Split out of the page because this is the part where a mistake is
// serious: the code is the only credential a visitor presents, and
// everything downstream trusts what comes back from here. Keeping it a
// function of (client, code) means it can be tested against a stub
// rather than only by opening a URL and looking.

import type { FilterMode } from "./pedigree-v3";

export interface BranchShare {
  id: string;
  treeId: string;
  rootPersonId: string;
  gensDown: number;
  mode: FilterMode;
  gensUp: number;
  showNotes: boolean;
  showPhotos: boolean;
  createdAt: string;
}

// The shape of the query this needs, and nothing more — so a test can
// supply one without standing up a Supabase client.
//
// PromiseLike rather than Promise: PostgREST's builder is a thenable, not
// a Promise, and typing this tighter would only mean casting the real
// client at the one call site that matters.
export interface ShareReader {
  from(table: string): {
    select(cols: string): {
      eq(
        col: string,
        val: string
      ): {
        maybeSingle(): PromiseLike<{ data: unknown; error: unknown }>;
      };
    };
  };
}

// A 32-byte hex code, and nothing else. Checked before the query rather
// than after: it costs nothing, and it means a code-shaped probe is the
// only thing that ever reaches the database.
const CODE = /^[0-9a-f]{64}$/;

const MODES: ReadonlySet<string> = new Set<FilterMode>([
  "everyone",
  "extended",
  "strict-lineage",
  "production",
  "branch",
]);

export function isFilterMode(v: unknown): v is FilterMode {
  return typeof v === "string" && MODES.has(v);
}

type Row = {
  id: string;
  tree_id: string;
  root_person_id: string;
  gens_down: number | null;
  mode: string | null;
  gens_up: number | null;
  show_notes: boolean | null;
  show_photos: boolean | null;
  created_at: string;
  revoked_at: string | null;
};

const COLUMNS =
  "id, tree_id, root_person_id, gens_down, mode, gens_up, show_notes, show_photos, created_at, revoked_at";

// Fetches the row (or null on a malformed code / db error, which a
// caller can't and shouldn't tell apart from "revoked" is up to it to
// decide — resolveBranchShare collapses both, resolveShareForPage keeps
// revoked distinct).
async function queryRow(db: ShareReader, code: string): Promise<Row | null> {
  if (!CODE.test(code)) return null;
  const { data, error } = await db
    .from("branch_shares")
    .select(COLUMNS)
    .eq("code", code)
    .maybeSingle();
  if (error || !data) return null;
  return data as Row;
}

// Defensive against hand-edited rows: a mode outside the five-value
// allow-list falls back to "branch" — the narrowest reading — rather
// than reaching computeRelatedSet with a value it doesn't recognise.
function rowToShare(row: Row): BranchShare {
  return {
    id: row.id,
    treeId: row.tree_id,
    rootPersonId: row.root_person_id,
    gensDown: row.gens_down ?? 6,
    mode: isFilterMode(row.mode) ? row.mode : "branch",
    gensUp: row.gens_up ?? 6,
    showNotes: row.show_notes ?? false,
    showPhotos: row.show_photos ?? true,
    createdAt: row.created_at,
  };
}

export async function resolveBranchShare(
  db: ShareReader,
  code: string
): Promise<BranchShare | null> {
  const row = await queryRow(db, code);
  if (!row) return null;
  // A withdrawn link is indistinguishable from one that never existed.
  // Anything else tells whoever holds an old link that it used to work,
  // which is a fact about the family they no longer have a right to.
  if (row.revoked_at) return null;
  return rowToShare(row);
}

export type ShareResolution =
  | { state: "ok"; share: BranchShare }
  | { state: "revoked" }
  | { state: "unknown" };

// Same lookup as resolveBranchShare, but for the pages that show a
// friendly explanation instead of a bare 404: they need to tell "this
// link was withdrawn" apart from "this link never existed", which
// resolveBranchShare deliberately can't (its callers are APIs, where
// that distinction must stay hidden from a probe).
export async function resolveShareForPage(
  db: ShareReader,
  code: string
): Promise<ShareResolution> {
  const row = await queryRow(db, code);
  if (!row) return { state: "unknown" };
  if (row.revoked_at) return { state: "revoked" };
  return { state: "ok", share: rowToShare(row) };
}
