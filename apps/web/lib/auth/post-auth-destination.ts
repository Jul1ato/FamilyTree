import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  extractInviteCodeFromNext,
  peekInviteByCode,
} from "@/lib/auth/invite-gate";

/**
 * Only allow same-origin relative paths (no open redirects).
 */
export function sanitizeAppPath(path: string, fallback = "/trees"): string {
  const trimmed = path.trim();
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.includes("://")
  ) {
    return fallback;
  }
  return trimmed;
}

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
    const joined = await tryJoinInvite(db, userId, inviteCode);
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

async function tryJoinInvite(
  db: SupabaseClient,
  userId: string,
  code: string
): Promise<string | null> {
  const preview = await peekInviteByCode(code);
  if (!preview) return null;

  // Already a member — open the tree regardless of invite state.
  const { data: existing } = await db
    .from("memberships")
    .select("tree_id")
    .eq("tree_id", preview.treeId)
    .eq("user_id", userId)
    .maybeSingle();
  if (existing?.tree_id) return existing.tree_id as string;

  if (preview.accepted) {
    // Someone else used this single-use link.
    return null;
  }
  if (new Date(preview.expiresAt) < new Date()) return null;
  if (preview.createdBy === userId) return null;

  const { data: treeId, error } = await db.rpc("accept_tree_invite", { code });
  if (error || !treeId) return null;
  return treeId as string;
}
