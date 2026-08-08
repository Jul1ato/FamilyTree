"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath, revalidateTag } from "next/cache";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { CreateInviteSchema, ChangeMemberRoleSchema } from "@/lib/validation/schemas";
import { inviteRateLimit } from "@/lib/ratelimit";
import { canManageMembers } from "@/lib/auth/member-perms";
import logger from "@/lib/logger";

export type InviteRole = "viewer" | "editor" | "admin";

const MANAGE_FORBIDDEN =
  "Only an admin (beheerder) or the tree owner can manage members and invites.";

async function requireMemberManager(treeId: string): Promise<
  | { ok: true; userId: string; role: "owner" | "admin" | "editor" | "viewer" }
  | { ok: false; message: string }
> {
  // Server-verified (auth.getUser) — every caller goes on to mutate via
  // the service role, so the cookie JWT must be revalidated here.
  const { requireVerifiedUser } = await import("@/lib/supabase/session-user");
  const { db, user } = await requireVerifiedUser();
  if (!user) return { ok: false, message: "You must be signed in." };

  const { data: membership } = await db
    .from("memberships")
    .select("role")
    .eq("tree_id", treeId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (!membership) {
    return { ok: false, message: MANAGE_FORBIDDEN };
  }

  // Heal demoted owners for permission checks (trees.owner_id wins).
  const treeOwnerId = await getTreeOwnerId(treeId);
  const role = (
    isProtectedTreeOwner(user.id, membership.role as string, treeOwnerId)
      ? "owner"
      : membership.role
  ) as "owner" | "admin" | "editor" | "viewer";

  if (!canManageMembers(role)) {
    return { ok: false, message: MANAGE_FORBIDDEN };
  }
  return { ok: true, userId: user.id, role };
}

/**
 * Mirror a privileged membership change into auth_events_audit, which
 * carries the actor's IP/user-agent (membership_audit does not) and is
 * unwritable from the client. Best-effort — never blocks the action.
 */
async function recordMembershipAuthEvent(
  event: "member_removed" | "member_role_changed",
  treeId: string,
  actorId: string,
  metadata: Record<string, unknown>
): Promise<void> {
  const [{ recordAuthEvent }, { headers }] = await Promise.all([
    import("@/lib/audit/auth-events"),
    import("next/headers"),
  ]);
  await recordAuthEvent({
    event,
    userId: actorId,
    treeId,
    headers: await headers(),
    metadata,
  });
}

/**
 * MFA gate for privileged mutations. `fresh` demands a recent
 * second-factor verification (destructive ops: member removal, role
 * changes).
 *
 * `redirectTo` is passed straight through to the caller's error result:
 * a server action can't redirect a fetch, so the client renders it as a
 * "Verify 2FA →" link that comes back to this members page.
 */
async function requireMfa(
  treeId: string,
  fresh = false
): Promise<
  { ok: true } | { ok: false; message: string; redirectTo?: string }
> {
  const db = await createSupabaseServerClient();
  const { requireMfaStepUp } = await import("@/lib/auth/mfa-stepup");
  const result = await requireMfaStepUp(
    db as unknown as import("@supabase/supabase-js").SupabaseClient,
    { fresh, next: `/t/${treeId}/members` }
  );
  return result.ok
    ? { ok: true }
    : { ok: false, message: result.message, redirectTo: result.redirectTo };
}

/** Tree creator from trees.owner_id — protected even if membership.role was demoted. */
async function getTreeOwnerId(
  treeId: string
): Promise<string | null> {
  const { serviceSupabase } = await import("@/lib/supabase/service");
  const sv = serviceSupabase();
  const { data } = await sv
    .from("trees")
    .select("owner_id")
    .eq("id", treeId)
    .maybeSingle();
  return (data?.owner_id as string | undefined) ?? null;
}

function isProtectedTreeOwner(
  userId: string,
  membershipRole: string,
  treeOwnerId: string | null
): boolean {
  return membershipRole === "owner" || (!!treeOwnerId && userId === treeOwnerId);
}

export type CreateInviteResult =
  | { ok: true; code: string; url: string; id: string; expiresAt: string; role: InviteRole }
  | {
      ok: false;
      error: "forbidden" | "mfa_verify" | "unknown";
      message: string;
      /** Only on "mfa_verify": where to go to satisfy the gate. */
      redirectTo?: string;
    };

export async function createInvite(
  treeId: string,
  role: InviteRole,
  invitedEmail?: string
): Promise<CreateInviteResult> {
  const emailInput = invitedEmail?.trim() || undefined;
  const validated = CreateInviteSchema.safeParse({
    treeId,
    role,
    invitedEmail: emailInput,
  });
  if (!validated.success) {
    return { ok: false, error: "forbidden", message: validated.error.issues[0].message };
  }

  const gate = await requireMemberManager(treeId);
  if (!gate.ok) {
    return { ok: false, error: "forbidden", message: gate.message };
  }

  // Only the tree owner may mint admin invites.
  if (role === "admin" && gate.role !== "owner") {
    return {
      ok: false,
      error: "forbidden",
      message: "Only the tree owner can invite someone as admin.",
    };
  }

  const mfa = await requireMfa(treeId);
  if (!mfa.ok) {
    return {
      ok: false,
      error: "mfa_verify",
      message: mfa.message,
      redirectTo: mfa.redirectTo,
    };
  }

  const { success: rlOk } = await inviteRateLimit.limit(gate.userId);
  if (!rlOk) {
    return { ok: false, error: "unknown", message: "Invite rate limit reached. Try again later." };
  }

  // 32 random bytes → 64-char hex. Plenty of entropy for an invite code.
  const code = randomBytes(32).toString("hex");

  // Service role after the manager check — works for admins even before
  // migration 0030 updates the invite RLS policies.
  const { serviceSupabase } = await import("@/lib/supabase/service");
  const sv = serviceSupabase();
  const { data: insertedInvite, error } = await sv
    .from("tree_invites")
    .insert({
      tree_id: treeId,
      code,
      role,
      created_by: gate.userId,
      invited_email: validated.data.invitedEmail?.toLowerCase() ?? null,
    })
    .select("id, expires_at")
    .single();
  if (error) {
    logger.error({ err: error, treeId }, "createInvite failed");
    return { ok: false, error: "unknown", message: error.message };
  }

  const db = await createSupabaseServerClient();
  await db.from("membership_audit").insert({
    tree_id: treeId,
    actor_id: gate.userId,
    invite_id: insertedInvite?.id ?? null,
    event: "invite_created",
    new_role: role,
  }).then(({ error: auditErr }) => {
    if (auditErr) logger.warn({ err: auditErr, treeId }, "membership_audit insert failed");
  });

  // App origin for the shareable link — never the marketing site.
  const { appOrigin } = await import("@/lib/app-origin");
  const base = await appOrigin();
  const url = `${base}/invite/${code}`;

  revalidateTag(`members:${treeId}`);
  return {
    ok: true,
    code,
    url,
    id: insertedInvite.id as string,
    expiresAt: insertedInvite.expires_at as string,
    role,
  };
}

export type RevokeInviteResult =
  | { ok: true }
  | {
      ok: false;
      error: "forbidden" | "mfa_verify" | "unknown";
      message: string;
      redirectTo?: string;
    };

export async function revokeInvite(
  treeId: string,
  inviteId: string
): Promise<RevokeInviteResult> {
  const gate = await requireMemberManager(treeId);
  if (!gate.ok) {
    return { ok: false, error: "forbidden", message: gate.message };
  }

  const mfa = await requireMfa(treeId);
  if (!mfa.ok) {
    return {
      ok: false,
      error: "mfa_verify",
      message: mfa.message,
      redirectTo: mfa.redirectTo,
    };
  }

  const { serviceSupabase } = await import("@/lib/supabase/service");
  const sv = serviceSupabase();

  // Only the creator can revoke their own invite links.
  const { data: invite } = await sv
    .from("tree_invites")
    .select("id, created_by")
    .eq("id", inviteId)
    .eq("tree_id", treeId)
    .maybeSingle();
  if (!invite) {
    return {
      ok: false,
      error: "unknown",
      message: "Invite not found — it may already have been removed.",
    };
  }
  if (invite.created_by !== gate.userId) {
    return {
      ok: false,
      error: "forbidden",
      message: "You can only revoke invite links you created.",
    };
  }

  const db = await createSupabaseServerClient();

  // Audit first while the invite row still exists (FK on invite_id).
  await db.from("membership_audit").insert({
    tree_id: treeId,
    actor_id: gate.userId,
    invite_id: inviteId,
    event: "invite_revoked",
  }).then(({ error: auditErr }) => {
    if (auditErr) logger.warn({ err: auditErr, treeId }, "membership_audit insert failed");
  });

  const { data: deleted, error } = await sv
    .from("tree_invites")
    .delete()
    .eq("id", inviteId)
    .eq("tree_id", treeId)
    .eq("created_by", gate.userId)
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
      error: "auth" | "not_found" | "expired" | "used" | "self" | "already_member" | "unknown";
      message: string;
    };

export async function acceptInvite(code: string): Promise<AcceptInviteResult> {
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
  | { ok: false; message: string; redirectTo?: string };

export type ListMembersResult = {
  members: Member[];
  error: string | null;
};

export async function listMembers(treeId: string): Promise<ListMembersResult> {
  const gate = await requireMemberManager(treeId);
  if (!gate.ok) {
    return { members: [], error: gate.message };
  }

  const db = await createSupabaseServerClient();
  const { data, error } = await db.rpc("list_tree_members", {
    p_tree_id: treeId,
  });

  // Before migration 0030 the RPC only allows owners. Fall back to a
  // service-role read so admins can manage members immediately.
  if (error) {
    if (error.code === "42501") {
      try {
        const members = await listMembersViaService(treeId);
        return { members, error: null };
      } catch (err) {
        logger.error({ err, treeId }, "listMembersViaService failed");
        return { members: [], error: error.message };
      }
    }
    logger.error({ err: error, treeId }, "list_tree_members RPC failed");
    return { members: [], error: `${error.code ?? "error"}: ${error.message}` };
  }
  if (!data) {
    return { members: [], error: null };
  }
  const rows = data as Array<{
    user_id: string;
    email: string;
    display_name: string | null;
    role: string;
    added_at: string;
  }>;
  const treeOwnerId = await getTreeOwnerId(treeId);
  const members = rows.map((r) => ({
    userId: r.user_id,
    email: r.email,
    displayName: r.display_name ?? null,
    // Always surface trees.owner_id as owner — even if membership was demoted.
    role: (isProtectedTreeOwner(r.user_id, r.role, treeOwnerId)
      ? "owner"
      : r.role) as Member["role"],
    addedAt: r.added_at,
  }));
  return { members, error: null };
}

async function listMembersViaService(treeId: string): Promise<Member[]> {
  const { serviceSupabase } = await import("@/lib/supabase/service");
  const sv = serviceSupabase();
  const { data: mems, error } = await sv
    .from("memberships")
    .select("user_id, role, added_at")
    .eq("tree_id", treeId)
    .order("added_at", { ascending: true });
  if (error) throw error;
  if (!mems?.length) return [];

  const ids = mems.map((m) => m.user_id as string);
  const { data: profiles } = await sv
    .from("profiles")
    .select("id, display_name")
    .in("id", ids);
  const nameById = new Map(
    (profiles ?? []).map((p) => [p.id as string, (p.display_name as string | null) ?? null])
  );

  const { data: tree } = await sv
    .from("trees")
    .select("owner_id")
    .eq("id", treeId)
    .maybeSingle();
  const treeOwnerId = (tree?.owner_id as string | undefined) ?? null;

  const members: Member[] = [];
  for (const m of mems) {
    const { data } = await sv.auth.admin.getUserById(m.user_id as string);
    const uid = m.user_id as string;
    const rawRole = m.role as string;
    members.push({
      userId: uid,
      email: data.user?.email ?? "",
      displayName: nameById.get(uid) ?? null,
      role: (isProtectedTreeOwner(uid, rawRole, treeOwnerId)
        ? "owner"
        : rawRole) as Member["role"],
      addedAt: m.added_at as string,
    });
  }
  return members;
}

export async function removeMember(
  treeId: string,
  userId: string
): Promise<MemberActionResult> {
  const gate = await requireMemberManager(treeId);
  if (!gate.ok) return { ok: false, message: gate.message };

  // Destructive: demand a fresh second-factor verification.
  const mfa = await requireMfa(treeId, true);
  if (!mfa.ok) {
    return { ok: false, message: mfa.message, redirectTo: mfa.redirectTo };
  }

  const { serviceSupabase } = await import("@/lib/supabase/service");
  const sv = serviceSupabase();

  const treeOwnerId = await getTreeOwnerId(treeId);
  if (treeOwnerId && userId === treeOwnerId) {
    return { ok: false, message: "The tree owner cannot be removed." };
  }

  const { data: target } = await sv
    .from("memberships")
    .select("role")
    .eq("tree_id", treeId)
    .eq("user_id", userId)
    .maybeSingle();
  if (!target) return { ok: false, message: "Member not found." };
  if (isProtectedTreeOwner(userId, target.role as string, treeOwnerId)) {
    return { ok: false, message: "The tree owner cannot be removed." };
  }
  // Invited admins cannot remove anyone — only the tree owner manages memberships.
  if (gate.role !== "owner") {
    return {
      ok: false,
      message: "Only the tree owner can remove members.",
    };
  }

  const { error } = await sv
    .from("memberships")
    .delete()
    .eq("tree_id", treeId)
    .eq("user_id", userId)
    .neq("role", "owner");
  if (error) return { ok: false, message: error.message };

  const db = await createSupabaseServerClient();
  await db.from("membership_audit").insert({
    tree_id: treeId,
    actor_id: gate.userId,
    target_id: userId,
    event: "member_removed",
  }).then(({ error: auditErr }) => {
    if (auditErr) logger.warn({ err: auditErr, treeId }, "membership_audit insert failed");
  });
  await recordMembershipAuthEvent("member_removed", treeId, gate.userId, {
    targetId: userId,
  });

  revalidateTag(`members:${treeId}`);
  return { ok: true };
}

/** Leave a tree you were invited to. Owners cannot leave. */
export async function leaveTree(treeId: string): Promise<MemberActionResult> {
  // Server-verified — the delete below runs via the service role.
  const { requireVerifiedUser } = await import("@/lib/supabase/session-user");
  const { user } = await requireVerifiedUser();
  if (!user) return { ok: false, message: "You must be signed in." };

  const { serviceSupabase } = await import("@/lib/supabase/service");
  const sv = serviceSupabase();

  const { data: membership } = await sv
    .from("memberships")
    .select("role")
    .eq("tree_id", treeId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (!membership) {
    return { ok: false, message: "You are not a member of this tree." };
  }

  const { data: tree } = await sv
    .from("trees")
    .select("owner_id")
    .eq("id", treeId)
    .maybeSingle();
  const treeOwnerId = (tree?.owner_id as string | undefined) ?? null;

  if (isProtectedTreeOwner(user.id, membership.role as string, treeOwnerId)) {
    return {
      ok: false,
      message: "The tree owner cannot leave. Transfer ownership first.",
    };
  }

  // Audit while membership still exists (RLS/FK friendly).
  await sv
    .from("membership_audit")
    .insert({
      tree_id: treeId,
      actor_id: user.id,
      target_id: user.id,
      event: "member_removed",
      old_role: membership.role,
      metadata: { reason: "self_left" },
    })
    .then(({ error: auditErr }) => {
      if (auditErr) {
        logger.warn({ err: auditErr, treeId }, "membership_audit leave insert failed");
      }
    });

  const { data: deleted, error } = await sv
    .from("memberships")
    .delete()
    .eq("tree_id", treeId)
    .eq("user_id", user.id)
    .neq("role", "owner")
    .select("user_id")
    .maybeSingle();

  if (error) return { ok: false, message: error.message };
  if (!deleted) {
    return { ok: false, message: "Could not leave this tree. Try again." };
  }

  revalidateTag(`members:${treeId}`);
  revalidatePath("/trees");
  revalidatePath(`/t/${treeId}`);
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

  const gate = await requireMemberManager(treeId);
  if (!gate.ok) return { ok: false, message: gate.message };

  // Destructive: demand a fresh second-factor verification.
  const mfa = await requireMfa(treeId, true);
  if (!mfa.ok) {
    return { ok: false, message: mfa.message, redirectTo: mfa.redirectTo };
  }

  const { serviceSupabase } = await import("@/lib/supabase/service");
  const sv = serviceSupabase();

  const treeOwnerId = await getTreeOwnerId(treeId);
  if (treeOwnerId && userId === treeOwnerId) {
    return { ok: false, message: "The tree owner's role cannot be changed." };
  }

  const { data: target } = await sv
    .from("memberships")
    .select("role")
    .eq("tree_id", treeId)
    .eq("user_id", userId)
    .maybeSingle();
  if (!target) return { ok: false, message: "Member not found." };
  if (isProtectedTreeOwner(userId, target.role as string, treeOwnerId)) {
    return { ok: false, message: "The tree owner's role cannot be changed." };
  }
  // Invited admins cannot change roles — only the tree owner manages memberships.
  if (gate.role !== "owner") {
    return {
      ok: false,
      message: "Only the tree owner can change member roles.",
    };
  }

  const { data: updated, error } = await sv
    .from("memberships")
    .update({ role: newRole })
    .eq("tree_id", treeId)
    .eq("user_id", userId)
    .neq("role", "owner")
    .select("user_id")
    .maybeSingle();
  if (error) return { ok: false, message: error.message };
  if (!updated) return { ok: false, message: "Member not found." };

  const db = await createSupabaseServerClient();
  await db.from("membership_audit").insert({
    tree_id: treeId,
    actor_id: gate.userId,
    target_id: userId,
    event: "role_changed",
    new_role: newRole,
  }).then(({ error: auditErr }) => {
    if (auditErr) logger.warn({ err: auditErr, treeId }, "membership_audit insert failed");
  });
  await recordMembershipAuthEvent("member_role_changed", treeId, gate.userId, {
    targetId: userId,
    newRole,
  });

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

  const gate = await requireMemberManager(treeId);
  if (!gate.ok) return { ok: false, message: gate.message };

  const { serviceSupabase } = await import("@/lib/supabase/service");
  const { data, error } = await serviceSupabase()
    .from("tree_invites")
    .update({ role })
    .eq("id", inviteId)
    .eq("tree_id", treeId)
    .eq("created_by", gate.userId)
    .is("accepted_at", null)
    .select("id")
    .maybeSingle();

  if (error) return { ok: false, message: error.message };
  if (!data) {
    return {
      ok: false,
      message: "That invite is gone, already accepted, or not yours to edit.",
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
  createdBy: string;
  /** True when only one specific email can accept (the email itself is never exposed). */
  emailLocked: boolean;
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
    createdBy: row.createdBy,
    emailLocked: row.emailLocked,
  };
}

// ─── Branch shares ───────────────────────────────────────────────────────
//
// A read-only link to one line of the tree, for relatives who want to see
// their own side without an account and without seeing the rest of it.
// Minting one is gated exactly like an invite — the same manager check,
// the same second-factor step-up, the same rate limit — because it is the
// same decision: showing family data to someone outside the tree.
//
// The link is revocable and never expires on its own. An invite that goes
// stale is a small annoyance; a branch link that stops working is a
// relative who thinks the family tree is broken.

export interface BranchShareRow {
  id: string;
  code: string;
  url: string;
  rootPersonId: string;
  rootName: string;
  gensDown: number;
  createdAt: string;
}

export type CreateBranchShareResult =
  | { ok: true; share: BranchShareRow }
  | {
      ok: false;
      error: "forbidden" | "mfa_verify" | "unknown";
      message: string;
      redirectTo?: string;
    };

export async function createBranchShare(
  treeId: string,
  rootPersonId: string,
  gensDown: number
): Promise<CreateBranchShareResult> {
  const gate = await requireMemberManager(treeId);
  if (!gate.ok) {
    return { ok: false, error: "forbidden", message: gate.message };
  }

  const mfa = await requireMfa(treeId);
  if (!mfa.ok) {
    return {
      ok: false,
      error: "mfa_verify",
      message: mfa.message,
      redirectTo: mfa.redirectTo,
    };
  }

  const { success: rlOk } = await inviteRateLimit.limit(gate.userId);
  if (!rlOk) {
    return {
      ok: false,
      error: "unknown",
      message: "Share link rate limit reached. Try again later.",
    };
  }

  const depth = Number.isInteger(gensDown) ? Math.min(6, Math.max(1, gensDown)) : 6;

  const { serviceSupabase } = await import("@/lib/supabase/service");
  const sv = serviceSupabase();

  // The person has to be in THIS tree. Without this check a manager of
  // one tree could mint a public link to a branch of another — the code
  // is generated here, so nothing downstream would question it.
  const { data: person } = await sv
    .from("persons")
    .select("id, name")
    .eq("id", rootPersonId)
    .eq("tree_id", treeId)
    .maybeSingle();
  if (!person) {
    return {
      ok: false,
      error: "forbidden",
      message: "That person is not in this tree.",
    };
  }

  const code = randomBytes(32).toString("hex");
  const { data: inserted, error } = await sv
    .from("branch_shares")
    .insert({
      tree_id: treeId,
      root_person_id: rootPersonId,
      code,
      gens_down: depth,
      created_by: gate.userId,
    })
    .select("id, created_at")
    .single();
  if (error) {
    logger.error({ err: error, treeId }, "createBranchShare failed");
    return { ok: false, error: "unknown", message: error.message };
  }

  const db = await createSupabaseServerClient();
  await db
    .from("membership_audit")
    .insert({
      tree_id: treeId,
      actor_id: gate.userId,
      event: "branch_share_created",
      metadata: { share_id: inserted.id, root_person_id: rootPersonId },
    })
    .then(({ error: auditErr }) => {
      if (auditErr) logger.warn({ err: auditErr, treeId }, "membership_audit insert failed");
    });

  const { appOrigin } = await import("@/lib/app-origin");
  const base = await appOrigin();

  revalidateTag(`members:${treeId}`);
  revalidatePath(`/t/${treeId}/members`);
  return {
    ok: true,
    share: {
      id: inserted.id as string,
      code,
      url: `${base}/share/${code}`,
      rootPersonId,
      rootName: (person.name as string | null) ?? "",
      gensDown: depth,
      createdAt: inserted.created_at as string,
    },
  };
}

export type RevokeBranchShareResult =
  | { ok: true }
  | {
      ok: false;
      error: "forbidden" | "mfa_verify" | "unknown";
      message: string;
      redirectTo?: string;
    };

export async function revokeBranchShare(
  treeId: string,
  shareId: string
): Promise<RevokeBranchShareResult> {
  const gate = await requireMemberManager(treeId);
  if (!gate.ok) {
    return { ok: false, error: "forbidden", message: gate.message };
  }

  const mfa = await requireMfa(treeId);
  if (!mfa.ok) {
    return {
      ok: false,
      error: "mfa_verify",
      message: mfa.message,
      redirectTo: mfa.redirectTo,
    };
  }

  const { serviceSupabase } = await import("@/lib/supabase/service");
  const sv = serviceSupabase();

  // Any manager may withdraw any of the tree's links, unlike invites,
  // which only their creator can revoke. A link that is out in the world
  // showing the family to strangers is the tree's problem, not its
  // author's, and the person who needs it gone at 11pm may not be the
  // person who created it.
  const { data: revoked, error } = await sv
    .from("branch_shares")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", shareId)
    .eq("tree_id", treeId)
    .is("revoked_at", null)
    .select("id")
    .maybeSingle();
  if (error) {
    logger.error({ err: error, treeId }, "revokeBranchShare failed");
    return { ok: false, error: "unknown", message: error.message };
  }
  if (!revoked) {
    return {
      ok: false,
      error: "unknown",
      message: "Share link not found — it may already have been withdrawn.",
    };
  }

  const db = await createSupabaseServerClient();
  await db
    .from("membership_audit")
    .insert({
      tree_id: treeId,
      actor_id: gate.userId,
      event: "branch_share_revoked",
      metadata: { share_id: shareId },
    })
    .then(({ error: auditErr }) => {
      if (auditErr) logger.warn({ err: auditErr, treeId }, "membership_audit insert failed");
    });

  revalidateTag(`members:${treeId}`);
  revalidatePath(`/t/${treeId}/members`);
  return { ok: true };
}

export async function listBranchShares(
  treeId: string
): Promise<BranchShareRow[]> {
  const gate = await requireMemberManager(treeId);
  if (!gate.ok) return [];

  const { serviceSupabase } = await import("@/lib/supabase/service");
  const sv = serviceSupabase();
  const { data, error } = await sv
    .from("branch_shares")
    .select("id, code, root_person_id, gens_down, created_at, persons(name)")
    .eq("tree_id", treeId)
    .is("revoked_at", null)
    .order("created_at", { ascending: false });
  if (error) {
    logger.warn({ err: error, treeId }, "listBranchShares failed");
    return [];
  }

  const { appOrigin } = await import("@/lib/app-origin");
  const base = await appOrigin();
  return (data ?? []).map((r) => {
    const row = r as unknown as {
      id: string;
      code: string;
      root_person_id: string;
      gens_down: number | null;
      created_at: string;
      persons: { name: string | null } | { name: string | null }[] | null;
    };
    const person = Array.isArray(row.persons) ? row.persons[0] : row.persons;
    return {
      id: row.id,
      code: row.code,
      url: `${base}/share/${row.code}`,
      rootPersonId: row.root_person_id,
      rootName: person?.name ?? "",
      gensDown: row.gens_down ?? 6,
      createdAt: row.created_at,
    };
  });
}
