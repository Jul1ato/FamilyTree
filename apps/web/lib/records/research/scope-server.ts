import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { TreePerson } from "@/lib/tree/types";
import { buildResearchScope, type GeographicOverride } from "./scope";
export async function personResearchScope(
  db: SupabaseClient,
  person: TreePerson,
  objective: string,
  enabled: string[],
  override?: GeographicOverride,
) {
  const { data: details, error: personError } = await db
    .from("persons")
    .select("notes")
    .eq("id", person.id)
    .eq("alive", false)
    .eq("hidden", false)
    .maybeSingle();
  if (personError || !details) throw new Error("context_no_longer_visible");
  const { data, error } = await db
    .from("life_events")
    .select("kind,event_date,place_text,info,place:places(name)")
    .eq("person_id", person.id)
    .order("event_date")
    .limit(50);
  if (error) throw new Error("context_incomplete");
  const events = (data ?? []).map((e) => ({
    kind: e.kind,
    text: [
      e.event_date,
      (e.place as unknown as { name: string } | null)?.name,
      e.place_text,
      e.info,
    ]
      .filter(Boolean)
      .join(" · ")
      .slice(0, 1000),
  }));
  return buildResearchScope(
    { ...person, notes: details.notes },
    objective,
    enabled,
    override,
    events,
  );
}
