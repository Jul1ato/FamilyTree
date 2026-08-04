import "server-only";
import { serviceSupabase } from "@/lib/supabase/service";
import { getClientIp } from "@/lib/request-ip";
import logger from "@/lib/logger";

// Writer for auth_events_audit (migration 0040). Uses the service role
// because the most important events — failed sign-ins — happen before a
// session exists, and the table denies writes to authenticated/anon by
// design so the trail can't be rewritten from the client.
//
// Every call is best-effort: an audit write must never break the user's
// action. Failures are logged and swallowed.

export type AuthAuditEvent =
  | "login_success"
  | "login_failure"
  | "logout"
  | "password_reset_requested"
  | "mfa_enrolled"
  | "mfa_unenrolled"
  | "mfa_challenge_failed"
  | "member_removed"
  | "member_role_changed"
  // A whole-tree GEDCOM download: every person, every relationship, every
  // date, hidden people included. It belongs in the trail next to sign-ins
  // and MFA changes. Requires migration 0055 to be applied first — the
  // insert below swallows its errors, so a missing enum value would drop
  // these events silently.
  | "tree_export";

export interface AuthAuditEntry {
  event: AuthAuditEvent;
  userId?: string | null;
  /** Only for events with no resolvable account (failed login). */
  email?: string | null;
  treeId?: string | null;
  headers?: Headers | null;
  metadata?: Record<string, unknown>;
}

export async function recordAuthEvent(entry: AuthAuditEntry): Promise<void> {
  try {
    const sv = serviceSupabase();
    const { error } = await sv.from("auth_events_audit").insert({
      event: entry.event,
      user_id: entry.userId ?? null,
      email: entry.email ? entry.email.trim().toLowerCase() : null,
      tree_id: entry.treeId ?? null,
      ip: entry.headers ? getClientIp(entry.headers) : null,
      user_agent: entry.headers?.get("user-agent")?.slice(0, 500) ?? null,
      metadata: entry.metadata ?? null,
    });
    if (error) {
      logger.warn({ err: error, event: entry.event }, "auth_events_audit insert failed");
    }
  } catch (err) {
    logger.warn({ err, event: entry.event }, "auth_events_audit write threw");
  }
}
