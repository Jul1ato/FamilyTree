import "server-only";
import { serviceSupabase } from "@/lib/supabase/service";

// Invite codes are 64-char hex (32 random bytes). Accept any non-empty
// path segment so older/shorter codes still validate if present in DB.
const INVITE_PATH = /^\/invite\/([^/?#]+)$/;

export function extractInviteCodeFromNext(next: string): string | null {
  try {
    const raw = next.startsWith("http")
      ? new URL(next).pathname
      : next.split("?")[0]?.split("#")[0] ?? "";
    const path = raw.startsWith("/") ? raw : `/${raw}`;
    const m = path.match(INVITE_PATH);
    return m?.[1] ? decodeURIComponent(m[1]) : null;
  } catch {
    return null;
  }
}

export type InvitePreviewRow = {
  treeId: string;
  treeName: string;
  role: string;
  expiresAt: string;
  accepted: boolean;
  createdBy: string;
};

/**
 * Look up an invite by code for the public invite landing page and the
 * invite-only signup gate.
 *
 * Uses the service role (bypasses RLS) because:
 * - Invitees are often logged out (anon has no SELECT on tree_invites)
 * - peek_tree_invite was historically GRANTed only to authenticated
 *
 * The code itself is the capability (64-char hex) — knowing it is enough.
 */
export async function peekInviteByCode(code: string): Promise<InvitePreviewRow | null> {
  if (!code) return null;
  const sv = serviceSupabase();

  const { data, error } = await sv
    .from("tree_invites")
    .select("tree_id, role, expires_at, accepted_at, created_by")
    .eq("code", code)
    .maybeSingle();

  if (error) {
    console.error("[invite-gate] tree_invites select failed", error.message);
    return null;
  }
  if (!data) return null;

  const { data: tree, error: treeErr } = await sv
    .from("trees")
    .select("name")
    .eq("id", data.tree_id as string)
    .maybeSingle();

  if (treeErr) {
    console.error("[invite-gate] trees select failed", treeErr.message);
  }

  return {
    treeId: data.tree_id as string,
    treeName: (tree?.name as string | undefined) ?? "Family tree",
    role: data.role as string,
    expiresAt: data.expires_at as string,
    accepted: !!data.accepted_at,
    createdBy: data.created_by as string,
  };
}

export type OpenInviteResult =
  | {
      ok: true;
      code: string;
      treeId: string;
      treeName: string;
      role: string;
    }
  | { ok: false; reason: "missing" | "invalid" | "used" | "expired" };

/**
 * True only when `next` points at `/invite/{code}` and that invite is
 * still open (exists, not accepted, not expired). Used to gate account
 * creation — signup is invite-only.
 */
export async function resolveOpenInvite(next: string): Promise<OpenInviteResult> {
  const code = extractInviteCodeFromNext(next);
  if (!code) return { ok: false, reason: "missing" };

  const preview = await peekInviteByCode(code);
  if (!preview) return { ok: false, reason: "invalid" };
  if (preview.accepted) return { ok: false, reason: "used" };
  if (new Date(preview.expiresAt) < new Date()) {
    return { ok: false, reason: "expired" };
  }

  return {
    ok: true,
    code,
    treeId: preview.treeId,
    treeName: preview.treeName,
    role: preview.role,
  };
}

/** Accounts created within this window are treated as "new" for OAuth gates. */
const NEW_USER_WINDOW_MS = 5 * 60 * 1000;

export function isNewlyCreatedUser(createdAt: string | undefined | null): boolean {
  if (!createdAt) return false;
  const t = new Date(createdAt).getTime();
  if (Number.isNaN(t)) return false;
  return Date.now() - t < NEW_USER_WINDOW_MS;
}
