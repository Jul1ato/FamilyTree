import { cache } from "react";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { TreePayload, TreePerson, TreeRelation } from "./types";

// Shape the RPC returns, and the shape we normalize it into. Split out
// of fetchTreePayload so both the server-component path and the API
// revalidation route can call the same mapper.
type RawRpcResult = {
  persons: RawPersonRow[] | null;
  relations: [string, string, string][] | null;
};

export function normalizeTreePayload(raw: RawRpcResult | null): TreePayload {
  if (!raw) return { persons: [], relations: [] };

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
}

async function fetchRawPayload(db: SupabaseClient, treeId: string): Promise<TreePayload> {
  const { data, error } = await (db as unknown as {
    rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
  }).rpc("get_tree_payload", { p_tree_id: treeId });
  if (error) throw error;
  return normalizeTreePayload(data as RawRpcResult | null);
}

// Single-RPC fetch: all 13k persons + 22k relations in one server-side
// aggregate (see migration 0007). Replaces ~35 parallel PostgREST
// page-queries that previously took ~5s.
//
// React.cache() deduplicates within a single server render so concurrent
// Suspense boundaries or parallel segments don't double-fetch.
export const fetchTreePayload = cache(async (treeId: string): Promise<TreePayload> => {
  const db = await createSupabaseServerClient();
  return fetchRawPayload(db as unknown as SupabaseClient, treeId);
});

// Cheap fingerprint — count + max(updated_at) across persons + relations
// hashed on the DB side (see migration 0012). Used by the client IDB
// cache to skip re-fetching a tree that hasn't changed.
export const fetchTreeVersion = cache(async (treeId: string): Promise<string> => {
  const db = await createSupabaseServerClient();
  const { data, error } = await (db as unknown as {
    rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
  }).rpc("get_tree_version", { p_tree_id: treeId });
  if (error) throw error;
  return (data as string | null) ?? "";
});

// Server-side variant of the revalidation endpoint: the caller already
// has a Supabase client (e.g. the API route reusing the session cookie).
// Returns the current version, and the payload only if it has changed.
export async function fetchTreePayloadIfChanged(
  db: SupabaseClient,
  treeId: string,
  sinceVersion: string
): Promise<{ version: string; payload: TreePayload | null }> {
  const { data: versionData, error: versionErr } = await (db as unknown as {
    rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
  }).rpc("get_tree_version", { p_tree_id: treeId });
  if (versionErr) throw versionErr;
  const version = (versionData as string | null) ?? "";
  if (version && version === sinceVersion) {
    return { version, payload: null };
  }
  const payload = await fetchRawPayload(db, treeId);
  return { version, payload };
}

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
  const { data, error } = await (db as any).rpc("get_default_focus_person", { p_tree_id: treeId });
  if (error) throw error;
  return (data as string | null) ?? null;
}
