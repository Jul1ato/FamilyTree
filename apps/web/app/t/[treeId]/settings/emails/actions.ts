"use server";

import { revalidatePath } from "next/cache";
import { requireVerifiedUser } from "@/lib/supabase/session-user";
import { TreeEmailSettingsSchema } from "@/lib/validation/schemas";
import { normalizeRoles } from "@/lib/digest/tree-email-settings";
import logger from "@/lib/logger";

// Saving the tree's email settings. One row per tree in
// tree_email_settings (0058), written through the CALLER'S client rather
// than the service role — the table's insert/update policies are
// can_manage_privacy(tree_id), so the database is the enforcement and
// the check below is only there to produce a sentence instead of a
// PostgREST error code.
//
// No MFA step-up, unlike removing a member or changing a role: the worst
// outcome here is that a family stops receiving mail it can switch back
// on from the same page, and the change is visible to every member.

const FORBIDDEN =
  "Only an admin (beheerder) or the tree owner can change email settings.";

export type SaveEmailSettingsResult =
  | { ok: true }
  | { ok: false; error: "forbidden" | "invalid" | "unknown"; message: string };

export async function saveEmailSettings(
  treeId: string,
  input: unknown
): Promise<SaveEmailSettingsResult> {
  const parsed = TreeEmailSettingsSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "invalid", message: "Those settings aren't valid." };
  }

  const { db, user } = await requireVerifiedUser();
  if (!user) {
    return { ok: false, error: "forbidden", message: "You must be signed in." };
  }

  // Gated on the membership row, NOT on the healed owner used elsewhere
  // in the app (trees.owner_id winning over a demoted membership). The
  // write below goes through can_manage_privacy, which reads memberships
  // and nothing else — healing here would promise something the database
  // then refuses, which is a worse answer than this one.
  const { data: membership } = await db
    .from("memberships")
    .select("role")
    .eq("tree_id", treeId)
    .eq("user_id", user.id)
    .maybeSingle();
  const role = (membership as { role?: string } | null)?.role;
  if (role !== "owner" && role !== "admin") {
    return { ok: false, error: "forbidden", message: FORBIDDEN };
  }

  // Deduplicated and put in a fixed order on the way in. The table can't
  // express "no duplicates" as a check constraint, and a row that says
  // {viewer,viewer} would quietly cost a role its slot against the
  // cardinality limit.
  const digestRoles = normalizeRoles(parsed.data.digestRoles);
  const storyRoles = normalizeRoles(parsed.data.storyRoles);
  if (digestRoles.length === 0 || storyRoles.length === 0) {
    return { ok: false, error: "invalid", message: "Pick at least one role." };
  }

  const { error } = await db.from("tree_email_settings").upsert(
    {
      tree_id: treeId,
      digest_frequency: parsed.data.digestFrequency,
      story_frequency: parsed.data.storyFrequency,
      digest_roles: digestRoles,
      story_roles: storyRoles,
    },
    { onConflict: "tree_id" }
  );
  if (error) {
    logger.error({ err: error, treeId }, "email settings: save failed");
    // A member who isn't owner/admin gets here only by racing their own
    // demotion; everything else is a real fault.
    return { ok: false, error: "unknown", message: "Could not save. Try again." };
  }

  revalidatePath(`/t/${treeId}/settings/emails`);
  return { ok: true };
}
