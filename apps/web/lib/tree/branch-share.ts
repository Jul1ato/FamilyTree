// Resolving a share code to the branch it names.
//
// Split out of the page because this is the part where a mistake is
// serious: the code is the only credential a visitor presents, and
// everything downstream trusts what comes back from here. Keeping it a
// function of (client, code) means it can be tested against a stub
// rather than only by opening a URL and looking.

export interface BranchShare {
  id: string;
  treeId: string;
  rootPersonId: string;
  gensDown: number;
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

export async function resolveBranchShare(
  db: ShareReader,
  code: string
): Promise<BranchShare | null> {
  if (!CODE.test(code)) return null;

  const { data, error } = await db
    .from("branch_shares")
    .select("id, tree_id, root_person_id, gens_down, created_at, revoked_at")
    .eq("code", code)
    .maybeSingle();
  if (error || !data) return null;

  const row = data as {
    id: string;
    tree_id: string;
    root_person_id: string;
    gens_down: number | null;
    created_at: string;
    revoked_at: string | null;
  };
  // A withdrawn link is indistinguishable from one that never existed.
  // Anything else tells whoever holds an old link that it used to work,
  // which is a fact about the family they no longer have a right to.
  if (row.revoked_at) return null;

  return {
    id: row.id,
    treeId: row.tree_id,
    rootPersonId: row.root_person_id,
    gensDown: row.gens_down ?? 6,
    createdAt: row.created_at,
  };
}
