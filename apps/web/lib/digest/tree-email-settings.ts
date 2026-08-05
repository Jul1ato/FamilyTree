// What a tree has decided about its two mailings: how often, and to
// whom. One row per tree in tree_email_settings (0058), and an absent
// row means TREE_EMAIL_DEFAULTS — which is exactly the behaviour both
// crons had before the table existed.
//
// Read by three callers with three different clients: the digest cron
// and the story cron (service role, batched over every tree) and the
// settings page (the member's own client, one tree, under RLS). The
// parsing lives here so all three agree about what a malformed row
// means.
//
// Failing towards "the defaults" rather than towards "off" is
// deliberate. Every value in here is a decision a family made about
// mail they asked for; a column this code doesn't recognise should cost
// them nothing more than the customisation, never the mailing.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { DigestFrequency, StoryFrequency } from "./cadence";

/** Membership roles that can be addressed. Mirrors the tree_role enum. */
export const TREE_ROLES = ["owner", "admin", "editor", "viewer"] as const;
export type TreeRoleName = (typeof TREE_ROLES)[number];

export interface TreeEmailSettings {
  digestFrequency: DigestFrequency;
  storyFrequency: StoryFrequency;
  digestRoles: TreeRoleName[];
  storyRoles: TreeRoleName[];
}

/** Today's hardcoded behaviour, expressed as data. */
export const TREE_EMAIL_DEFAULTS: TreeEmailSettings = {
  digestFrequency: "weekly",
  storyFrequency: "weekly",
  digestRoles: [...TREE_ROLES],
  storyRoles: [...TREE_ROLES],
};

const DIGEST_FREQUENCIES: readonly DigestFrequency[] = [
  "off",
  "daily",
  "weekly",
  "biweekly",
  "monthly",
];
const STORY_FREQUENCIES: readonly StoryFrequency[] = [
  "off",
  "weekly",
  "biweekly",
  "monthly",
];

export function asDigestFrequency(v: unknown): DigestFrequency | null {
  return DIGEST_FREQUENCIES.includes(v as DigestFrequency)
    ? (v as DigestFrequency)
    : null;
}

export function asStoryFrequency(v: unknown): StoryFrequency | null {
  return STORY_FREQUENCIES.includes(v as StoryFrequency)
    ? (v as StoryFrequency)
    : null;
}

/**
 * Roles in TREE_ROLES order, deduplicated, unknown values dropped. The
 * order matters only for the settings page rendering the same list
 * every time; the crons use it as a set.
 *
 * An empty result is not a valid audience — see settingsFromRow.
 */
export function normalizeRoles(v: unknown): TreeRoleName[] {
  if (!Array.isArray(v)) return [];
  const present = new Set(v);
  return TREE_ROLES.filter((role) => present.has(role));
}

export interface TreeEmailSettingsRow {
  tree_id?: string;
  digest_frequency?: unknown;
  story_frequency?: unknown;
  digest_roles?: unknown;
  story_roles?: unknown;
}

/**
 * A row (or no row at all) as settings. Per field, not all-or-nothing:
 * a tree that has set a cadence and has a role array this code can't
 * read keeps its cadence.
 */
export function settingsFromRow(
  row: TreeEmailSettingsRow | null | undefined
): TreeEmailSettings {
  if (!row) return { ...TREE_EMAIL_DEFAULTS };
  const digestRoles = normalizeRoles(row.digest_roles);
  const storyRoles = normalizeRoles(row.story_roles);
  return {
    digestFrequency:
      asDigestFrequency(row.digest_frequency) ??
      TREE_EMAIL_DEFAULTS.digestFrequency,
    storyFrequency:
      asStoryFrequency(row.story_frequency) ?? TREE_EMAIL_DEFAULTS.storyFrequency,
    // The table forbids an empty array, so this only fires on a row full
    // of role names this build doesn't know — where silently addressing
    // nobody would look identical to a mailing that is switched on.
    digestRoles: digestRoles.length > 0 ? digestRoles : [...TREE_ROLES],
    storyRoles: storyRoles.length > 0 ? storyRoles : [...TREE_ROLES],
  };
}

/**
 * Every tree's settings in one query, for the crons — which enumerate
 * all trees and would otherwise do a round trip per tree to read four
 * small columns. Trees with no row are simply absent from the map;
 * callers pass whatever they get to settingsFromRow, which turns
 * `undefined` into the defaults.
 *
 * Throws on a query error rather than returning an empty map: silently
 * falling back to defaults for every tree would re-enable mailings that
 * families have switched off.
 */
export async function fetchAllTreeEmailSettings(
  svc: SupabaseClient
): Promise<Map<string, TreeEmailSettings>> {
  const { data, error } = await svc
    .from("tree_email_settings")
    .select("tree_id, digest_frequency, story_frequency, digest_roles, story_roles");
  if (error) throw new Error(error.message);
  const map = new Map<string, TreeEmailSettings>();
  for (const row of (data ?? []) as TreeEmailSettingsRow[]) {
    if (typeof row.tree_id === "string") {
      map.set(row.tree_id, settingsFromRow(row));
    }
  }
  return map;
}
