"use server";

import { revalidatePath } from "next/cache";
import { requireVerifiedUser } from "@/lib/supabase/session-user";
import { TreeAiSettingsSchema } from "@/lib/validation/schemas";
import { normalizeProviders } from "@/lib/records/ai-settings";
import logger from "@/lib/logger";

// Saving the tree's AI settings. One row per tree in tree_ai_settings
// (0059), written through the CALLER'S client rather than the service
// role — the table's insert/update policies are can_manage_privacy, so
// the database is the enforcement and the check below only exists to
// produce a sentence instead of a PostgREST error code.
//
// No MFA step-up, in line with the email settings: everything here is
// visible on the page, reversible from the same page, and the most
// consequential value ('auto') still writes only through each reviewer's
// own session, under their own RLS, into their own change_log rows.

const FORBIDDEN =
  "Only an admin (beheerder) or the tree owner can change the AI settings.";

export type SaveAiSettingsResult =
  | { ok: true }
  | { ok: false; error: "forbidden" | "invalid" | "unknown"; message: string };

export async function saveAiSettings(
  treeId: string,
  input: unknown
): Promise<SaveAiSettingsResult> {
  const parsed = TreeAiSettingsSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "invalid", message: "Those settings aren't valid." };
  }

  const { db, user } = await requireVerifiedUser();
  if (!user) {
    return { ok: false, error: "forbidden", message: "You must be signed in." };
  }

  // Gated on the membership row, not on the healed owner used elsewhere:
  // can_manage_privacy reads memberships and nothing else, and promising
  // something the database then refuses is a worse answer than this one.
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

  // Deduplicated and put in a fixed order. Unlike the email audiences an
  // empty array is legitimate here — "search nothing outside this tree"
  // is a real answer, and the only way to say it.
  const providers = normalizeProviders(parsed.data.enabledProviders);

  const { error } = await db.from("tree_ai_settings").upsert(
    {
      tree_id: treeId,
      apply_mode: parsed.data.applyMode,
      enabled_providers: providers,
    },
    { onConflict: "tree_id" }
  );
  if (error) {
    logger.error({ err: error, treeId }, "ai settings: save failed");
    return { ok: false, error: "unknown", message: "Could not save. Try again." };
  }

  revalidatePath(`/t/${treeId}/settings/ai`);
  return { ok: true };
}
