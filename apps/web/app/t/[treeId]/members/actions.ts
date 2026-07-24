"use server";

import { randomBytes } from "node:crypto";
import { headers } from "next/headers";
import { revalidatePath, revalidateTag } from "next/cache";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { CreateInviteSchema, ChangeMemberRoleSchema } from "@/lib/validation/schemas";
import { inviteRateLimit } from "@/lib/ratelimit";
import logger from "@/lib/logger";

export type InviteRole = "viewer" | "editor" | "admin";

export type CreateInviteResult =
  | { ok: true; code: string; url: string }
  | { ok: false; error: "forbidden" | "unknown"; message: string };

export async function createInvite(
  treeId: string,
  role: InviteRole
): Promise<CreateInviteResult> {
  const validated = CreateInviteSchema.safeParse({ treeId, role });
  if (!validated.success) {
    return { ok: false, error: "forbidden", message: validated.error.issues[0].message };
  }

  const db = await createSupabaseServerClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) {
    return {
      ok: false,
      error: "forbidden",
      message: "You must be signed in.",
    };
  }

  const { success: rlOk } = await inviteRateLimit.limit(user.id);
  if (!rlOk) {
    return { ok: false, error: "unknown", message: "Invite rate limit reached. Try again later." };
  }

  // 32 random bytes → 64-char hex. Plenty of entropy for an invite code.
  const code = randomBytes(32).toString("hex");

  const { data: insertedInvite, error } = await db.from("tree_invites").insert({
    tree_id: treeId,
    code,
    role,
    created_by: user.id,
  }).select("id").single();
  if (error) {
    if (error.code === "42501") {
      return {
        ok: false,
        error: "forbidden",
        message: "Only the tree owner can create invites.",
      };
    }
    logger.error({ err: error, treeId }, "createInvite failed");
    return { ok: false, error: "unknown", message: error.message };
  }

  await db.from("membership_audit").insert({
    tree_id: treeId,
    actor_id: user.id,
    invite_id: insertedInvite?.id ?? null,
    event: "invite_created",
    new_role: role,
  }).then(({ error: auditErr }) => {
    if (auditErr) logger.warn({ err: auditErr, treeId }, "membership_audit insert failed");
  });

  // Prefer NEXT_PUBLIC_SITE_URL when set (deterministic across envs and
  // immune to weird proxy/host-header behaviour); fall back to the
  // request host so local dev still works without configuration.
  const configured = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "");
  let base = configured ?? "";
  if (!base) {
    const h = await headers();
    const host = h.get("host") ?? "";
    const proto = h.get("x-forwarded-proto") ?? "https";
    base = host ? `${proto}://${host}` : "";
  }
  const url = `${base}/invite/${code}`;

  revalidateTag(`members:${treeId}`);
  return { ok: true, code, url };
}

export type RevokeInviteResult =
  | { ok: true }
  | { ok: false; error: "forbidden" | "unknown"; message: string };

export async function revokeInvite(
  treeId: string,
  inviteId: string
): Promise<RevokeInviteResult> {
  const db = await createSupabaseServerClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) {
    return {
      ok: false,
      error: "forbidden",
      message: "You must be signed in.",
    };
  }

  const { data: membership } = await db
    .from("memberships")
    .select("role")
    .eq("tree_id", treeId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (membership?.role !== "owner") {
    return {
      ok: false,
      error: "forbidden",
      message: "Only the tree owner can revoke invites.",
    };
  }

  // Audit first while the invite row still exists (FK on invite_id).
  // Then delete via service role — PostgREST + RLS can return success
  // with 0 rows deleted, which looked like "Intrekken did nothing" and
  // left expired invites sitting in the list.
  await db.from("membership_audit").insert({
    tree_id: treeId,
    actor_id: user.id,
    invite_id: inviteId,
    event: "invite_revoked",
  }).then(({ error: auditErr }) => {
    if (auditErr) logger.warn({ err: auditErr, treeId }, "membership_audit insert failed");
  });

  const { serviceSupabase } = await import("@/lib/supabase/service");
  const { data: deleted, error } = await serviceSupabase()
    .from("tree_invites")
    .delete()
    .eq("id", inviteId)
    .eq("tree_id", treeId)
    .select("id")
    .maybeSingle();

  if (error) {
    logger.error({ err: error, treeId, inviteId }, "revokeInvite delete failed");
    return { ok: false, error: "unknown", message: error.message };
  }
  if (!deleted) {
    return {
      ok: false,
      error: "unknown",
      message: "Invite not found — it may already have been removed.",
    };
  }

  revalidateTag(`members:${treeId}`);
  return { ok: true };
}

export type AcceptInviteResult =
  | { ok: true; treeId: string }
  | {
      ok: false;
      error: "auth" | "not_found" | "expired" | "used" | "unknown";
      message: string;
    };

export async function acceptInvite(code: string): Promise<AcceptInviteResult> {
  const db = await createSupabaseServerClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) {
    return { ok: false, error: "auth", message: "Sign in first." };
  }

  // The RPC runs as SECURITY DEFINER — it reads the invite, inserts the
  // membership, and marks the invite accepted, all in one DB call.
  const { data, error } = await db.rpc("accept_tree_invite", { code });
  if (error) {
    // Our plpgsql function raises with specific SQLSTATEs so the UI can
    // give precise messages. See 0005_invites.sql.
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
      default:
        return { ok: false, error: "unknown", message: error.message };
    }
  }

  revalidatePath("/trees");
  // Also invalidate the members cache for the tree being joined, so the owner
  // sees the new member appear immediately.
  revalidateTag(`members:${data as string}`);
  return { ok: true, treeId: data as string };
}

// ─── Member management ───────────────────────────────────────────────────

export interface Member {
  userId: string;
  email: string;
  displayName: string | null;
  role: "owner" | "admin" | "editor" | "viewer";
  addedAt: string;
}

export type MemberActionResult =
  | { ok: true }
  | { ok: false; message: string };

export type ListMembersResult = {
  members: Member[];
  error: string | null;
};

export async function listMembers(treeId: string): Promise<ListMembersResult> {
  const db = await createSupabaseServerClient();
  const { data, error } = await db.rpc("list_tree_members", {
    p_tree_id: treeId,
  });
  if (error) {
    logger.error({ err: error, treeId }, "list_tree_members RPC failed");
    // Common causes surfaced to the UI:
    //   - 42883 "function does not exist" → migration 0006 not applied
    //   - 42501 "not owner" → caller isn't the tree owner (shouldn't happen here,
    //     we guard in page.tsx, but surface anyway for debugging)
    return { members: [], error: `${error.code ?? "error"}: ${error.message}` };
  }
  if (!data) {
    return { members: [], error: null };
  }
  const members = (
    data as Array<{
      user_id: string;
      email: string;
      display_name: string | null;
      role: string;
      added_at: string;
    }>
  ).map((r) => ({
    userId: r.user_id,
    email: r.email,
    displayName: r.display_name ?? null,
    role: r.role as Member["role"],
    addedAt: r.added_at,
  }));
  return { members, error: null };
}

export async function removeMember(
  treeId: string,
  userId: string
): Promise<MemberActionResult> {
  const db = await createSupabaseServerClient();
  const { data: { user: actor } } = await db.auth.getUser();
  const { error } = await db
    .from("memberships")
    .delete()
    .eq("tree_id", treeId)
    .eq("user_id", userId);
  if (error) {
    if (error.code === "42501")
      return { ok: false, message: "Only the tree owner can remove members." };
    return { ok: false, message: error.message };
  }

  if (actor) {
    await db.from("membership_audit").insert({
      tree_id: treeId,
      actor_id: actor.id,
      target_id: userId,
      event: "member_removed",
    }).then(({ error: auditErr }) => {
      if (auditErr) logger.warn({ err: auditErr, treeId }, "membership_audit insert failed");
    });
  }

  revalidateTag(`members:${treeId}`);
  return { ok: true };
}

export async function changeMemberRole(
  treeId: string,
  userId: string,
  newRole: "viewer" | "editor" | "admin"
): Promise<MemberActionResult> {
  const validated = ChangeMemberRoleSchema.safeParse({ treeId, userId, newRole });
  if (!validated.success) {
    return { ok: false, message: validated.error.issues[0].message };
  }

  const db = await createSupabaseServerClient();
  const { data: { user: actor } } = await db.auth.getUser();
  const { error } = await db
    .from("memberships")
    .update({ role: newRole })
    .eq("tree_id", treeId)
    .eq("user_id", userId)
    .neq("role", "owner");
  if (error) {
    if (error.code === "42501")
      return { ok: false, message: "Only the tree owner can change roles." };
    return { ok: false, message: error.message };
  }

  if (actor) {
    await db.from("membership_audit").insert({
      tree_id: treeId,
      actor_id: actor.id,
      target_id: userId,
      event: "role_changed",
      new_role: newRole,
    }).then(({ error: auditErr }) => {
      if (auditErr) logger.warn({ err: auditErr, treeId }, "membership_audit insert failed");
    });
  }

  revalidateTag(`members:${treeId}`);
  return { ok: true };
}

export type UpdateInviteRoleResult =
  | { ok: true }
  | { ok: false; message: string };

/** Change the role on a still-open invite (not yet accepted). */
export async function updateInviteRole(
  treeId: string,
  inviteId: string,
  role: InviteRole
): Promise<UpdateInviteRoleResult> {
  const validated = CreateInviteSchema.safeParse({ treeId, role });
  if (!validated.success) {
    return { ok: false, message: validated.error.issues[0].message };
  }

  const db = await createSupabaseServerClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) return { ok: false, message: "You must be signed in." };

  const { data: membership } = await db
    .from("memberships")
    .select("role")
    .eq("tree_id", treeId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (membership?.role !== "owner") {
    return { ok: false, message: "Only the tree owner can change invite roles." };
  }

  // No owner UPDATE policy on tree_invites (accept path is SECURITY DEFINER).
  // Service role after the owner check above.
  const { serviceSupabase } = await import("@/lib/supabase/service");
  const { data, error } = await serviceSupabase()
    .from("tree_invites")
    .update({ role })
    .eq("id", inviteId)
    .eq("tree_id", treeId)
    .is("accepted_at", null)
    .select("id")
    .maybeSingle();

  if (error) return { ok: false, message: error.message };
  if (!data) {
    return {
      ok: false,
      message: "That invite is gone or already accepted — change the member's role instead.",
    };
  }

  revalidateTag(`members:${treeId}`);
  return { ok: true };
}

// ─── Invite landing ──────────────────────────────────────────────────────

// Minimal read used by the invite landing page to show "Join TREE as
// viewer". Goes through a SECURITY DEFINER RPC so the invitee doesn't
// need RLS access to the invites table.
export interface InvitePreview {
  treeId: string;
  treeName: string;
  role: InviteRole | "owner";
  expiresAt: string;
  accepted: boolean;
}

export async function peekInvite(code: string): Promise<InvitePreview | null> {
  const { peekInviteByCode } = await import("@/lib/auth/invite-gate");
  const row = await peekInviteByCode(code);
  if (!row) return null;
  return {
    treeId: row.treeId,
    treeName: row.treeName,
    role: row.role as InviteRole | "owner",
    expiresAt: row.expiresAt,
    accepted: row.accepted,
  };
}
