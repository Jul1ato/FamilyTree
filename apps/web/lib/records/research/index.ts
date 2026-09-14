import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Investigation } from "./contracts";
import { ResearchError } from "./access";
import { displayableDate } from "@/lib/tree/fetch";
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
  const [{ data, error }, persons] = await Promise.all([
    db
      .from("research_investigations")
      .select("id,title,person_id,status,revision,updated_at")
      .eq("tree_id", treeId)
      .order("updated_at", { ascending: false })
      .limit(50),
    peopleQuery === null ? [] : readResearchPeople(db, treeId, peopleQuery),
  ]);
  if (error) throw new ResearchError("research_unavailable", 503);
  return {
    enabled: true,
    queueConfigured: queueConfigured(),
    investigations: data ?? [],
    persons,
  };
}

/** The ancestor picker needs thirty names, not the graph or research settings. */
export async function readResearchPeople(db: SupabaseClient, treeId: string, term: string) {
  let request = db.from("persons").select("id,name,birth_date")
    .eq("tree_id", treeId).eq("alive", false).eq("hidden", false)
    .order("source_id", { ascending: true, nullsFirst: false }).order("id");
  if (term) request = request.ilike("name", `%${term.replace(/[\\%_]/g, "\\$&")}%`);
  const { data, error } = await request.limit(30);
  if (error) throw new ResearchError("research_unavailable", 503);
  return (data ?? []).map(person => ({ id: person.id as string, name: (person.name ?? "") as string,
    birth: displayableDate(person.birth_date, null) }));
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
