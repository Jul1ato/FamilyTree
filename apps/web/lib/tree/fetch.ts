import { cache } from "react";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { TreePayload, TreePerson, TreeRelation } from "./types";

// Single-RPC fetch: all 13k persons + 22k relations in one server-side
// aggregate (see migration 0007). Replaces ~35 parallel PostgREST
// page-queries that previously took ~5s.
//
// React.cache() deduplicates within a single server render so concurrent
// Suspense boundaries or parallel segments don't double-fetch.
export const fetchTreePayload = cache(async (treeId: string): Promise<TreePayload> => {
  const db = await createSupabaseServerClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (db as any).rpc("get_tree_payload", { p_tree_id: treeId });
  if (error) throw error;
  if (!data) return { persons: [], relations: [] };

  const raw = data as { persons: RawPersonRow[] | null; relations: [string, string, string][] | null };

  const persons: TreePerson[] = (raw.persons ?? []).map((row) => ({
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
    avatarPath: row.avatar_path ?? null,
    updatedAt: row.updated_at ?? "",
  }));

  const relations: TreeRelation[] = [];
  for (const [p1, p2, kindStr] of raw.relations ?? []) {
    let code: 1 | 3 | 9;
    if (kindStr === "partner") code = 1;
    else if (kindStr === "parent_child") code = 3;
    else if (kindStr === "lives_with") code = 9;
    else continue;
    relations.push([p1, p2, code]);
  }

  return { persons, relations };
});

type RawPersonRow = {
  id: string;
  name: string | null;
  gender: string | null;
  nickname: string | null;
  first_name: string | null;
  middle_name: string | null;
  surname: string | null;
  birth_date: string | null;
  birth_date_raw: string | null;
  death_date: string | null;
  death_date_raw: string | null;
  alive: boolean | null;
  notes: string | null;
  is_placeholder: boolean | null;
  avatar_path: string | null;
  updated_at: string | null;
};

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

// Pick the best starting person via a single RPC instead of a
// sequential while-loop that could fire 17+ round-trips.
export async function defaultFocusPersonId(treeId: string): Promise<string | null> {
  const db = await createSupabaseServerClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (db as any).rpc("get_default_focus_person", { p_tree_id: treeId });
  if (error) throw error;
  return (data as string | null) ?? null;
}
