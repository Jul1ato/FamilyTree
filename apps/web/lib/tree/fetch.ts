import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { TreePayload, TreePerson, TreeRelation } from "./types";

// Fetches all persons + relations for a tree. ~13k persons + ~22k
// relations for the demo data. We page in PARALLEL — getting the count
// first, then firing all range() queries at once. Sequential paging
// was ~65s (13 round-trips of ~5s each thanks to Supabase's cold-cache
// RLS planning); parallel brings it down to the slowest single page.

const PAGE_SIZE = 1000;

export async function fetchTreePayload(treeId: string): Promise<TreePayload> {
  const db = await createSupabaseServerClient();

  const [persons, relations] = await Promise.all([
    fetchAllPersons(db, treeId),
    fetchAllRelations(db, treeId),
  ]);

  return { persons, relations };
}

type Db = Awaited<ReturnType<typeof createSupabaseServerClient>>;

async function fetchAllPersons(db: Db, treeId: string): Promise<TreePerson[]> {
  const total = await count(db, "persons", treeId);
  const pages = Math.ceil(total / PAGE_SIZE);
  const results = await Promise.all(
    Array.from({ length: pages }, (_, i) => personsPage(db, treeId, i))
  );
  return results.flat();
}

async function personsPage(
  db: Db,
  treeId: string,
  pageIndex: number
): Promise<TreePerson[]> {
  const from = pageIndex * PAGE_SIZE;
  const to = from + PAGE_SIZE - 1;
  const { data, error } = await db
    .from("persons")
    .select(
      "id, name, gender, nickname, first_name, middle_name, surname, birth_date, birth_date_raw, death_date, death_date_raw, alive, notes, is_placeholder, updated_at"
    )
    .eq("tree_id", treeId)
    .order("source_id", { ascending: true })
    .range(from, to);
  if (error) throw error;
  if (!data) return [];
  return data.map((row) => ({
    id: row.id,
    name: row.name ?? "",
    gender: (row.gender as "M" | "V" | "X" | null) ?? "X",
    nickname: row.nickname ?? "",
    firstName: row.first_name ?? "",
    middleName: row.middle_name ?? "",
    surname: row.surname ?? "",
    birth: displayableDate(row.birth_date, row.birth_date_raw),
    birthRaw: row.birth_date_raw ?? null,
    death: displayableDate(row.death_date, row.death_date_raw),
    deathRaw: row.death_date_raw ?? null,
    alive: (row.alive as boolean | null) ?? null,
    notes: row.notes ?? "",
    isPlaceholder: !!row.is_placeholder,
    updatedAt: row.updated_at ?? "",
  }));
}

async function fetchAllRelations(db: Db, treeId: string): Promise<TreeRelation[]> {
  const total = await count(db, "relations", treeId);
  const pages = Math.ceil(total / PAGE_SIZE);
  const results = await Promise.all(
    Array.from({ length: pages }, (_, i) => relationsPage(db, treeId, i))
  );
  return results.flat();
}

async function relationsPage(
  db: Db,
  treeId: string,
  pageIndex: number
): Promise<TreeRelation[]> {
  const from = pageIndex * PAGE_SIZE;
  const to = from + PAGE_SIZE - 1;
  const { data, error } = await db
    .from("relations")
    .select("person1_id, person2_id, kind")
    .eq("tree_id", treeId)
    .range(from, to);
  if (error) throw error;
  if (!data) return [];
  const out: TreeRelation[] = [];
  for (const row of data) {
    const kind = row.kind as "partner" | "parent_child" | "lives_with" | "other";
    let code: 1 | 3 | 9;
    if (kind === "partner") code = 1;
    else if (kind === "parent_child") code = 3;
    else if (kind === "lives_with") code = 9;
    else continue;
    out.push([row.person1_id, row.person2_id, code]);
  }
  return out;
}

// The Haza `PERIODE` / `PERIODETOT` columns store dates as an opaque
// packed integer (e.g. "31919586", "4687:2225") that we haven't decoded
// yet. Until we do, show a date string only if it looks like a real
// date — a year, ISO YYYY-MM-DD, or DD-MM-YYYY. Otherwise return null
// so the UI just omits the field instead of printing gibberish.
function displayableDate(
  decoded: string | null | undefined,
  raw: string | null | undefined
): string | null {
  const candidate = decoded ?? raw ?? null;
  if (!candidate) return null;
  const s = candidate.trim();
  if (!s) return null;
  if (/^\d{4}$/.test(s)) return s;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  if (/^\d{2}-\d{2}-\d{4}$/.test(s)) return s;
  return null;
}

async function count(db: Db, table: string, treeId: string): Promise<number> {
  const { count: c, error } = await db
    .from(table)
    .select("*", { count: "exact", head: true })
    .eq("tree_id", treeId);
  if (error) throw error;
  return c ?? 0;
}

// Pick a rich starting person — the one with the most children in the
// tree. In the Haza demo data, person #1 is the modern author with a
// sparse network, which makes for a weak first view. Seeding at the
// person with the most descendants shows a dense tree immediately.
//
// Implementation: we fetch just the parent_child relations (~one query,
// filtered by kind), tally person2_id (the parent side), and return the
// top one. Fetched columns are tiny, and this runs once per page load.
export async function defaultFocusPersonId(
  treeId: string
): Promise<string | null> {
  const db = await createSupabaseServerClient();

  // Paged fetch of just parent_child relations. Could be a few thousand
  // rows — still cheap at ~100 KB.
  const pageSize = 1000;
  const tally = new Map<string, number>();
  let from = 0;
  while (true) {
    const { data, error } = await db
      .from("relations")
      .select("person2_id")
      .eq("tree_id", treeId)
      .eq("kind", "parent_child")
      .range(from, from + pageSize - 1);
    if (error) throw error;
    if (!data || data.length === 0) break;
    for (const r of data) {
      const id = r.person2_id as string;
      tally.set(id, (tally.get(id) ?? 0) + 1);
    }
    if (data.length < pageSize) break;
    from += pageSize;
  }

  if (tally.size === 0) {
    // Fallback: first non-placeholder person.
    const { data } = await db
      .from("persons")
      .select("id")
      .eq("tree_id", treeId)
      .eq("is_placeholder", false)
      .order("source_id", { ascending: true })
      .limit(1)
      .maybeSingle();
    return data?.id ?? null;
  }

  let bestId: string | null = null;
  let bestCount = -1;
  for (const [id, c] of tally) {
    if (c > bestCount) {
      bestCount = c;
      bestId = id;
    }
  }

  // Prefer non-placeholder — if the top has a placeholder name, look
  // for the next best with a real name.
  if (bestId) {
    const { data: best } = await db
      .from("persons")
      .select("id, is_placeholder")
      .eq("id", bestId)
      .maybeSingle();
    if (best?.is_placeholder) {
      const sorted = [...tally.entries()].sort((a, b) => b[1] - a[1]);
      for (const [id] of sorted) {
        const { data: p } = await db
          .from("persons")
          .select("id, is_placeholder")
          .eq("id", id)
          .maybeSingle();
        if (p && !p.is_placeholder) return id;
      }
    }
  }

  return bestId;
}
