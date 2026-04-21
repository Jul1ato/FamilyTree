"use server";

import { randomBytes } from "node:crypto";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type InviteRole = "viewer" | "editor";

export type CreateInviteResult =
  | { ok: true; code: string; url: string }
  | { ok: false; error: "forbidden" | "unknown"; message: string };

export async function createInvite(
  treeId: string,
  role: InviteRole
): Promise<CreateInviteResult> {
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

  // 32 random bytes → 64-char hex. Plenty of entropy for an invite code.
  const code = randomBytes(32).toString("hex");

  const { error } = await db.from("tree_invites").insert({
    tree_id: treeId,
    code,
    role,
    created_by: user.id,
  });
  if (error) {
    if (error.code === "42501") {
      return {
        ok: false,
        error: "forbidden",
        message: "Only the tree owner can create invites.",
      };
    }
    return { ok: false, error: "unknown", message: error.message };
  }

  // Derive the URL from the actual request host so it works in any
  // environment (local, preview, production) without env var config.
  const h = await headers();
  const host = h.get("host") ?? "";
  const proto = h.get("x-forwarded-proto") ?? "https";
  const base = host
    ? `${proto}://${host}`
    : (process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") ?? "");
  const url = `${base}/invite/${code}`;

  revalidatePath(`/t/${treeId}/members`);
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
  const { error } = await db
    .from("tree_invites")
    .delete()
    .eq("id", inviteId)
    .eq("tree_id", treeId);
  if (error) {
    if (error.code === "42501") {
      return {
        ok: false,
        error: "forbidden",
        message: "Only the tree owner can revoke invites.",
      };
    }
    return { ok: false, error: "unknown", message: error.message };
  }
  revalidatePath(`/t/${treeId}/members`);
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
  return { ok: true, treeId: data as string };
}

// ─── Member management ───────────────────────────────────────────────────

export interface Member {
  userId: string;
  email: string;
  role: "owner" | "editor" | "viewer";
  addedAt: string;
}

export type MemberActionResult =
  | { ok: true }
  | { ok: false; message: string };

export async function listMembers(treeId: string): Promise<Member[]> {
  const db = await createSupabaseServerClient();
  const { data, error } = await db.rpc("list_tree_members", {
    p_tree_id: treeId,
  });
  if (error || !data) return [];
  return (
    data as Array<{
      user_id: string;
      email: string;
      role: string;
      added_at: string;
    }>
  ).map((r) => ({
    userId: r.user_id,
    email: r.email,
    role: r.role as Member["role"],
    addedAt: r.added_at,
  }));
}

export async function removeMember(
  treeId: string,
  userId: string
): Promise<MemberActionResult> {
  const db = await createSupabaseServerClient();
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
  revalidatePath(`/t/${treeId}/members`);
  return { ok: true };
}

export async function changeMemberRole(
  treeId: string,
  userId: string,
  newRole: "viewer" | "editor"
): Promise<MemberActionResult> {
  const db = await createSupabaseServerClient();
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
  revalidatePath(`/t/${treeId}/members`);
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
  const db = await createSupabaseServerClient();
  const { data, error } = await db.rpc("peek_tree_invite", { code });
  if (error || !data || (Array.isArray(data) && data.length === 0)) return null;
  const row = Array.isArray(data) ? data[0] : data;
  return {
    treeId: row.tree_id as string,
    treeName: row.tree_name as string,
    role: row.role as InviteRole | "owner",
    expiresAt: row.expires_at as string,
    accepted: !!row.accepted,
  };
}
