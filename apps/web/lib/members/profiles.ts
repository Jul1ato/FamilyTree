import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { TranslationFn } from "@/lib/i18n/translations";

// Reading the roster as an ordinary member.
//
// `memberships` returns only your own row (0003) and `profiles` is
// self-select-only (0026), so none of this is reachable with a plain
// query — it all goes through list_tree_member_profiles (0075), which
// gates on is_tree_member and deliberately returns no email address.
// Emails remain owner/admin-only through list_tree_members (0030), and
// nothing on this page path should ever start carrying one.

export interface MemberProfile {
  userId: string;
  displayName: string | null;
  /** Ready to put in an <img src>, or null for the initials fallback. */
  avatarUrl: string | null;
  bio: string | null;
  location: string | null;
  /** The person node in this tree this member says they are, or null. */
  personId: string | null;
  role: string;
  addedAt: string;
}

interface RawRow {
  user_id: string;
  display_name: string | null;
  avatar_path: string | null;
  bio: string | null;
  location: string | null;
  person_id: string | null;
  role: string;
  added_at: string;
}

/**
 * The member-avatars bucket is PRIVATE, so this points at the app's own
 * proxy, which re-checks on every request that the caller shares a tree
 * with the person whose face it is. Never build a public storage URL —
 * the same rule lib/tree/avatar-url.ts states for person photos, and the
 * reason that bucket had to be flipped private after the fact.
 */
export function memberAvatarUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  return `/api/member-avatars/${path}`;
}

export async function listMemberProfiles(
  db: SupabaseClient,
  treeId: string
): Promise<MemberProfile[] | null> {
  const { data, error } = await db.rpc("list_tree_member_profiles", {
    p_tree_id: treeId,
  });
  // 42501 is the RPC's own "not a member" — the caller renders an empty
  // roster rather than an error, same as every other gated read here.
  if (error) return null;
  return ((data ?? []) as RawRow[]).map((r) => ({
    userId: r.user_id,
    displayName: r.display_name,
    avatarUrl: memberAvatarUrl(r.avatar_path),
    bio: r.bio,
    location: r.location,
    personId: r.person_id,
    role: r.role,
    addedAt: r.added_at,
  }));
}

/**
 * What to call someone on screen.
 *
 * Deliberately never falls back to an email or a raw id: a member who
 * has not set a name is "A member", the same words the History feed
 * already uses for them (actorName in lib/changes/sentence.ts). The
 * difference here is that this reads the CURRENT profiles row rather
 * than a change_log snapshot, so someone who sets their name today stops
 * being anonymous on their profile immediately — while the individual
 * history rows keep the name they were written with, which is the
 * git-author behaviour 0047 chose on purpose.
 */
/** The four roles already have translations (roleOwner/roleAdmin/…);
 *  this is just the lookup, so a role string from the database can't
 *  reach the page untranslated. */
export function roleLabel(role: string, t: TranslationFn): string {
  switch (role) {
    case "owner":
      return t("roleOwner");
    case "admin":
      return t("roleAdmin");
    case "editor":
      return t("roleEditor");
    default:
      return t("roleViewer");
  }
}

export function memberDisplayName(
  profile: { displayName: string | null } | null | undefined,
  t: TranslationFn,
  isSelf = false
): string {
  if (isSelf) return t("profileYou");
  const name = profile?.displayName?.trim();
  return name ? name : t("changesSomeone");
}
