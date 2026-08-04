import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

// Read a whole tree, for export.
//
// Paged under the CALLER'S own RLS, not the service role. The gate in the
// route has already established that this person may export the tree, but
// reading through their own client means a mistake in that gate cannot
// hand out a tree they were never entitled to — the database refuses
// independently. The one exception is `import_records`, which has no
// policies at all by design; that read is service-role and is called out
// where it happens.

const PAGE = 1000;

export interface ExportTree {
  id: string;
  name: string;
}

export interface ExportPerson {
  id: string;
  source_id: number | null;
  name: string;
  first_name: string;
  middle_name: string;
  surname: string;
  nickname: string;
  gender: "M" | "V" | "X" | null;
  birth_date: string | null;
  birth_date_raw: string | null;
  birth_place_id: string | null;
  death_date: string | null;
  death_date_raw: string | null;
  death_place_id: string | null;
  alive: boolean | null;
  notes: string;
  hidden: boolean;
}

export interface ExportRelation {
  id: string;
  source_id: number | null;
  person1_id: string;
  person2_id: string;
  kind: "partner" | "parent_child" | "lives_with" | "other";
  marriage_flag: boolean;
  marriage_date: string | null;
  marriage_date_raw: string | null;
  marriage_place_id: string | null;
  relationship_type: string | null;
  relationship_type_raw: string | null;
  is_ended: boolean;
  end_date: string | null;
  end_date_raw: string | null;
  end_place_id: string | null;
  end_place_text: string;
  notes: string;
}

export interface ExportEvent {
  id: string;
  source_id: number | null;
  person_id: string | null;
  relation_id: string | null;
  kind: string;
  event_date: string | null;
  event_date_raw: string | null;
  event_date_end: string | null;
  event_date_end_raw: string | null;
  place_id: string | null;
  place_text: string;
  profession: string;
  residence: string;
  specification: string;
  info: string;
  age_at_event: number | null;
}

export interface ExportSource {
  id: string;
  source_id: number | null;
  title: string;
  citation: string;
}

export interface ExportPersonSource {
  person_id: string;
  source_id: string;
  note: string;
}

export interface ExportPlace {
  id: string;
  name: string;
}

export interface ExportFragment {
  record_type: string;
  entity_table: string | null;
  entity_id: string | null;
  raw: string;
}

export interface TreeExportData {
  tree: ExportTree;
  persons: ExportPerson[];
  relations: ExportRelation[];
  events: ExportEvent[];
  sources: ExportSource[];
  personSources: ExportPersonSource[];
  places: ExportPlace[];
  fragments: ExportFragment[];
}

/**
 * Page through a table. Ordered by a stable key so the pages do not
 * overlap or skip rows — `order by created_at` alone would do both on
 * rows sharing a timestamp, which every bulk import produces by the
 * thousand.
 */
async function pageAll<T>(
  db: SupabaseClient,
  table: string,
  columns: string,
  treeId: string,
  orderBy: string
): Promise<T[]> {
  const out: T[] = [];
  let from = 0;
  for (;;) {
    const { data, error } = await db
      .from(table)
      .select(columns)
      .eq("tree_id", treeId)
      .order(orderBy, { ascending: true, nullsFirst: false })
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    if (!data || data.length === 0) break;
    out.push(...(data as unknown as T[]));
    if (data.length < PAGE) break;
    from += PAGE;
  }
  return out;
}

export async function readTreeForExport(
  db: SupabaseClient,
  serviceDb: SupabaseClient,
  treeId: string
): Promise<TreeExportData> {
  const { data: tree, error: treeErr } = await db
    .from("trees")
    .select("id, name")
    .eq("id", treeId)
    .single();
  if (treeErr || !tree) throw treeErr ?? new Error("tree not found");

  // `source_id asc nulls last, id` is what makes the export deterministic:
  // it is derived from content and insert identity, never from row order
  // or a timestamp.
  const persons = await pageAll<ExportPerson>(
    db,
    "persons",
    "id, source_id, name, first_name, middle_name, surname, nickname, gender, birth_date, birth_date_raw, birth_place_id, death_date, death_date_raw, death_place_id, alive, notes, hidden",
    treeId,
    "source_id"
  );

  const relations = await pageAll<ExportRelation>(
    db,
    "relations",
    "id, source_id, person1_id, person2_id, kind, marriage_flag, marriage_date, marriage_date_raw, marriage_place_id, relationship_type, relationship_type_raw, is_ended, end_date, end_date_raw, end_place_id, end_place_text, notes",
    treeId,
    "source_id"
  );

  const events = await pageAll<ExportEvent>(
    db,
    "life_events",
    "id, source_id, person_id, relation_id, kind, event_date, event_date_raw, event_date_end, event_date_end_raw, place_id, place_text, profession, residence, specification, info, age_at_event",
    treeId,
    "source_id"
  );

  const sources = await pageAll<ExportSource>(
    db,
    "sources",
    "id, source_id, title, citation",
    treeId,
    "source_id"
  );

  const places = await pageAll<ExportPlace>(db, "places", "id, name", treeId, "name");

  // person_sources has no tree_id — it is scoped through the person, so
  // it is fetched by person id in chunks rather than by tree.
  const personSources: ExportPersonSource[] = [];
  const personIds = persons.map((p) => p.id);
  for (let i = 0; i < personIds.length; i += 200) {
    const slice = personIds.slice(i, i + 200);
    const { data, error } = await db
      .from("person_sources")
      .select("person_id, source_id, note")
      .in("person_id", slice);
    if (error) throw error;
    if (data) personSources.push(...(data as unknown as ExportPersonSource[]));
  }

  // The one service-role read in the export path.
  //
  // import_records has RLS enabled with zero policies and its grants
  // revoked (0054), so no caller-RLS client can read it — by design, it is
  // an archive. It is read here so that an unmapped vendor tag goes back
  // out on the record it came from, which is what "round-trip fidelity"
  // means for data this app has no column for. Nothing from it is shown
  // in the UI; it only ever reaches the downloaded file, which the caller
  // is already entitled to.
  const fragments: ExportFragment[] = [];
  {
    let from = 0;
    for (;;) {
      const { data, error } = await serviceDb
        .from("import_records")
        .select("record_type, entity_table, entity_id, raw")
        .eq("tree_id", treeId)
        .not("raw", "is", null)
        .order("id", { ascending: true })
        .range(from, from + PAGE - 1);
      if (error) throw error;
      if (!data || data.length === 0) break;
      fragments.push(...(data as unknown as ExportFragment[]));
      if (data.length < PAGE) break;
      from += PAGE;
    }
  }

  return {
    tree: tree as unknown as ExportTree,
    persons,
    relations,
    events,
    sources,
    personSources,
    places,
    fragments,
  };
}
