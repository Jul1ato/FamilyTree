import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { extractInviteCodeFromNext } from "@/lib/auth/invite-gate";
import { sanitizeAppPath } from "@/lib/auth/safe-path";

// Re-exported so the many server-side importers keep their import path;
// the rule itself lives in a non-server-only module because the client
// needs it too (see lib/auth/safe-path.ts).
export { sanitizeAppPath };

/**
 * Pick where to send a user after sign-in / email confirm / MFA.
 *
 * - Open invite in `next` → accept it (if still open) and open the tree
 * - Marketing `next=/trees/new` when they already have trees → `/trees`
 *   (otherwise they think they have no access)
 * - Invite already joined → open that tree
 */
export async function resolvePostAuthDestination(
  db: SupabaseClient,
  userId: string,
  rawNext: string
): Promise<string> {
  const next = sanitizeAppPath(rawNext || "/trees");

  const inviteCode = extractInviteCodeFromNext(next);
  if (inviteCode) {
    const joined = await tryJoinInvite(inviteCode);
    if (joined) return `/t/${joined}/tree-v6`;
    // Fall through to the invite landing page so they see why it failed.
    return `/invite/${inviteCode}`;
  }

  // Marketing site sends signup/login to /trees/new. Members who already
  // belong to a tree should land on their list, not an empty create form.
  if (next === "/trees/new" || next.startsWith("/trees/new?")) {
    const { count } = await db
      .from("memberships")
      .select("*", { count: "exact", head: true })
      .eq("user_id", userId);
    if ((count ?? 0) > 0) return "/trees";
  }

  return next;
}

async function tryJoinInvite(code: string): Promise<string | null> {
  const { acceptInviteCore, revalidateAfterInviteAccept } = await import(
    "@/lib/invites/accept"
  );
  // Routed through the same core the accept route and manual button use,
  // rather than a bespoke peek/pre-check/RPC — this one used to skip
  // revalidateAfterInviteAccept, which is why the owner's members list
  // could show "pending" long after the invite was actually accepted.
  const result = await acceptInviteCore(code);
  if (result.ok) {
    revalidateAfterInviteAccept(result.treeId);
    return result.treeId;
  }
  if (result.error === "already_member" && result.treeId) return result.treeId;
  return null;
}
