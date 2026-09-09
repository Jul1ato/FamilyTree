import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Investigation } from "./contracts";
import { contextFor, ResearchError } from "./access";
import { researchEnabled, queueConfigured } from "./runtime";

export type ResearchBootstrap = {
  enabled: boolean;
  queueConfigured: boolean;
  investigations: Array<Pick<Investigation, "id" | "title" | "status">>;
  persons: Array<{ id: string; name: string; birth: string | null }>;
  error?: boolean;
};

/** Use the caller's RLS-scoped client for both the page and API refreshes. */
export async function readResearchIndex(
  db: SupabaseClient,
  treeId: string,
  peopleQuery: string | null = null,
): Promise<ResearchBootstrap> {
  const [{ data, error }, context] = await Promise.all([
    db
      .from("research_investigations")
      .select("id,title,person_id,status,revision,updated_at")
      .eq("tree_id", treeId)
      .order("updated_at", { ascending: false })
      .limit(50),
    peopleQuery === null ? null : contextFor(db, treeId),
  ]);
  if (error) throw new ResearchError("research_unavailable", 503);
  return {
    enabled: true,
    queueConfigured: queueConfigured(),
    investigations: data ?? [],
    persons:
      context?.persons
        .filter((p) =>
          p.name.toLowerCase().includes((peopleQuery ?? "").toLowerCase()),
        )
        .slice(0, 30)
        .map((p) => ({ id: p.id, name: p.name, birth: p.birth })) ?? [],
  };
}

/** Decide the layout on the server, even when its saved data is unavailable. */
export async function readResearchBootstrap(
  db: SupabaseClient,
  treeId: string,
): Promise<ResearchBootstrap> {
  const initial: ResearchBootstrap = {
    enabled: researchEnabled(),
    queueConfigured: queueConfigured(),
    investigations: [],
    persons: [],
  };
  if (!initial.enabled) return initial;
  try {
    return await readResearchIndex(db, treeId, "");
  } catch {
    return { ...initial, error: true };
  }
}
