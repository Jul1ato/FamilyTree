import "server-only";
import { unstable_cache } from "next/cache";
import { serviceSupabase } from "@/lib/supabase/service";
import { isTreeMember } from "@/lib/auth/member-gate";
import { aiSettingsFromRow, type TreeAiSettings, type TreeAiSettingsRow } from "./ai-settings";

// ai-settings.ts itself has no server-only import (the review panel needs
// the apply-mode helpers client-side too), so the cached read lives here
// instead. One row per tree, changing only through saveAiSettings
// (app/t/[treeId]/records/actions.ts), which revalidates the same tag —
// same shape as layout.tsx's cachedTreeRow: gate on membership first, so
// a non-member never even reaches the cached service-role read.
export async function cachedTreeAiSettings(
  treeId: string,
  userId: string
): Promise<TreeAiSettings> {
  if (!(await isTreeMember(treeId, userId))) return aiSettingsFromRow(null);
  const row = await unstable_cache(
    async () => {
      const sv = serviceSupabase();
      const { data } = await sv
        .from("tree_ai_settings")
        .select(
          "apply_mode, enabled_providers, hints_enabled, reunion_enabled, reunion_voice, reunion_face, colorize_enabled"
        )
        .eq("tree_id", treeId)
        .maybeSingle();
      return (data as TreeAiSettingsRow | null) ?? null;
    },
    [`ai-settings:${treeId}`],
    { tags: [`ai-settings:${treeId}`], revalidate: 300 }
  )();
  return aiSettingsFromRow(row);
}
