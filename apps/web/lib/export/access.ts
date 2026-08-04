import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

// The export gate.
//
// A full-tree .ged is the most complete extraction this app can produce:
// every person, every relationship, every date, every note — and hidden
// people included, because an owner exporting their own tree should get
// their own tree. That makes it the app's most powerful exfiltration
// primitive, and it is gated at exactly the same bar as opening a medical
// document: owner or admin, with a FRESH second factor.
//
// The bar is not arbitrary. `persons_select` (0002) does NOT filter
// `hidden` — only application code does — so anything wider than
// owner/admin would depend on airtight app-side filtering of every row in
// the export path. Setting the gate here instead means the question never
// arises.

export type ExportAccess =
  | { ok: true }
  | { ok: false; reason: "not_entitled" };

/**
 * May this caller export this tree?
 *
 * `can_manage_privacy` is the exact predicate the medical RLS policies
 * use. It is SECURITY DEFINER, so it runs correctly on the caller's own
 * client, and it collapses non-member, viewer, editor and
 * nonexistent-tree into one falsy answer — which is what lets the route
 * return a uniform 404 and avoid being an existence oracle for tree ids.
 *
 * Deliberately NO `trees.owner_id` fallback. `tree_role_for` reads
 * memberships only, but the `ensure_owner_membership` trigger (0001,
 * protected by 0033) guarantees every owner a membership row, so the
 * fallback would buy nothing. The one in the tree layout is a display
 * affordance; export sits at the medical/privacy bar, not wider.
 */
export async function canExportTree(
  db: SupabaseClient,
  treeId: string
): Promise<ExportAccess> {
  const { data, error } = await db.rpc("can_manage_privacy", { t: treeId });
  if (error || data !== true) return { ok: false, reason: "not_entitled" };
  return { ok: true };
}

/** A filename a person can recognise a year later, from the tree's name. */
export function exportFileName(treeName: string, isoDate: string): string {
  const slug =
    treeName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/gi, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "family-tree";
  return `${slug}-${isoDate}.ged`;
}
