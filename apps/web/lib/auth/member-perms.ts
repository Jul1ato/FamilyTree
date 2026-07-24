import "server-only";

/** Roles allowed to invite users and manage memberships. */
export function canManageMembers(role: string | null | undefined): boolean {
  return role === "owner" || role === "admin";
}
