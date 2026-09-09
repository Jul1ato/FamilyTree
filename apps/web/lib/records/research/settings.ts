import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { aiSettingsFromRow, type TreeAiSettingsRow } from "../ai-settings";
/** Absent settings use product defaults; a failed settings read never grants provider access. */
export async function readResearchSettings(db: SupabaseClient, treeId: string) {
  const { data, error } = await db
    .from("tree_ai_settings")
    .select("*")
    .eq("tree_id", treeId)
    .maybeSingle();
  if (error) throw new Error("settings_unavailable");
  return aiSettingsFromRow(data as TreeAiSettingsRow | null);
}
