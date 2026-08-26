import "server-only";
import { revalidatePath, revalidateTag } from "next/cache";
import logger from "@/lib/logger";

export type AcceptInviteCoreResult =
  | { ok: true; treeId: string }
  | {
      ok: false;
      error: "auth" | "not_found" | "expired" | "used" | "self" | "already_member" | "unknown";
      message: string;
      /** Set when the invite row was found even though acceptance failed —
       *  lets an "already_member" caller redirect straight to the tree. */
      treeId?: string;
    };

/**
 * The one place that actually accepts an invite. Every caller — the
 * landing page's accept route, the manual "Accept" button, and the
 * post-auth redirect after login/signup/MFA — goes through this, so the
 * three used to diverge and one of them (the post-auth path) forgot to
 * revalidate the owner's members list. No revalidation happens in here:
 * callers decide when it's safe (see revalidateAfterInviteAccept below).
 */
export async function acceptInviteCore(code: string): Promise<AcceptInviteCoreResult> {
  const { getSessionUser } = await import("@/lib/supabase/session-user");
  const { db, user } = await getSessionUser();
  if (!user) {
    return { ok: false, error: "auth", message: "Sign in first." };
  }

  // Block self-invite and already-member before the RPC so we don't burn
  // the single-use code or upsert the creator's own role.
  const { serviceSupabase } = await import("@/lib/supabase/service");
  const sv = serviceSupabase();
  const { data: invite } = await sv
    .from("tree_invites")
    .select("id, tree_id, created_by, accepted_at, expires_at")
    .eq("code", code)
    .maybeSingle();

  if (!invite) {
    return {
      ok: false,
      error: "not_found",
      message: "That invite link isn't valid.",
    };
  }
  if (invite.created_by === user.id) {
    return {
      ok: false,
      error: "self",
      message: "You can't accept an invite you created yourself.",
    };
  }
  if (invite.accepted_at) {
    return {
      ok: false,
      error: "used",
      message: "This invite has already been used.",
    };
  }
  if (new Date(invite.expires_at as string) < new Date()) {
    return {
      ok: false,
      error: "expired",
      message: "This invite has expired. Ask the owner for a new one.",
    };
  }

  const { data: existing } = await db
    .from("memberships")
    .select("role")
    .eq("tree_id", invite.tree_id as string)
    .eq("user_id", user.id)
    .maybeSingle();
  if (existing) {
    return {
      ok: false,
      error: "already_member",
      message: "You're already a member of this tree.",
      treeId: invite.tree_id as string,
    };
  }

  // The RPC runs as SECURITY DEFINER — it reads the invite, inserts the
  // membership, and marks the invite accepted, all in one DB call.
  const { data, error } = await db.rpc("accept_tree_invite", { code });
  if (error) {
    // Our plpgsql function raises with specific SQLSTATEs so the UI can
    // give precise messages. See 0005_invites.sql / 0031.
    switch (error.code) {
      case "42501":
        return { ok: false, error: "auth", message: "Sign in first." };
      case "P0001":
        return {
          ok: false,
          error: "not_found",
          message: "That invite link isn't valid.",
        };
      case "P0002":
        return {
          ok: false,
          error: "used",
          message: "This invite has already been used.",
        };
      case "P0003":
        return {
          ok: false,
          error: "expired",
          message: "This invite has expired. Ask the owner for a new one.",
        };
      case "P0004":
        return {
          ok: false,
          error: "self",
          message: "You can't accept an invite you created yourself.",
        };
      case "P0005":
        return {
          ok: false,
          error: "already_member",
          message: "You're already a member of this tree.",
          treeId: invite.tree_id as string,
        };
      case "P0006":
        return {
          ok: false,
          error: "auth",
          message:
            "This invite is locked to a different email address. Sign in with the invited account.",
        };
      default:
        return { ok: false, error: "unknown", message: error.message };
    }
  }

  return { ok: true, treeId: data as string };
}

/**
 * Expire the caches an accepted invite affects: the owner's members list
 * (so "pending" flips to "accepted" without waiting on an unrelated
 * mutation) and the invitee's /trees list. Wrapped defensively — Next
 * throws if revalidateTag/revalidatePath run during a render phase, and
 * while every current caller is a safe context (route handler or server
 * action), a future render-phase caller should degrade to the members
 * page's own TTL backstop rather than 500.
 */
export function revalidateAfterInviteAccept(treeId: string): void {
  try {
    revalidatePath("/trees");
    revalidateTag(`members:${treeId}`);
  } catch (err) {
    logger.warn({ err, treeId }, "revalidateAfterInviteAccept failed");
  }
}
