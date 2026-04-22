import { cache } from "react";
import { unstable_cache } from "next/cache";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { serviceSupabase } from "@/lib/supabase/service";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { TreePayload, TreePerson, TreeRelation } from "./types";

// Shape the (slim) RPC returns, and the shape we normalize it into.
// The slim variant omits notes / birth_date_raw / death_date_raw — those
// are loaded lazily via get_person_details when the drawer opens.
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
    birth: displayableDate(row.birth_date, null),
    birthRaw: null,
    death: displayableDate(row.death_date, null),
    deathRaw: null,
    alive: (row.alive as boolean | null) ?? null,
    notes: null,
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
  }).rpc("get_tree_payload_slim", { p_tree_id: treeId });
  if (error) throw error;
  return normalizeTreePayload(data as RawRpcResult | null);
}

// Cached payload fetch keyed by treeId and tagged with `tree:{treeId}`.
// Uses the service-role client to bypass RLS — safe because tree payloads
// are identical across all members of a tree (the row-level policy is
// membership-based, not per-user). Membership gating happens in
// fetchTreePayload below, outside the cache.
//
// We instantiate the unstable_cache lazily because it captures the treeId
// into the cache key.
function cachedTreePayload(treeId: string) {
  return unstable_cache(
    async () => {
      const sv = serviceSupabase();
      // Scope the service query to the tree_id — the RPC already does
      // `where tree_id = p_tree_id`, so there's no cross-tenant leakage.
      return fetchRawPayload(sv, treeId);
    },
    [`tree-payload:${treeId}`],
    { tags: [`tree:${treeId}`] }
  );
}

// Primary server-component fetcher. Verifies the caller is a member of
// the tree (uncached, per-user), then serves from the shared server-side
// cache. A non-member gets an empty payload — same behavior as before
// but without ever touching the cache.
//
// React.cache() deduplicates within a single server render so concurrent
// Suspense boundaries or parallel segments don't double-fetch.
export const fetchTreePayload = cache(async (treeId: string): Promise<TreePayload> => {
  const db = (await createSupabaseServerClient()) as unknown as SupabaseClient;
  const { data: allowed } = await (db as unknown as {
    rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown }>;
  }).rpc("is_tree_member", { t: treeId });
  if (!allowed) return { persons: [], relations: [] };
  return cachedTreePayload(treeId)();
});

// Cheap fingerprint — count + max(updated_at) across persons + relations
// hashed on the DB side (see migration 0012). Used by the client IDB
// cache to skip re-fetching a tree that hasn't changed.
//
// Cached under the same `tree:{id}` tag as the payload so that SSR
// always returns a consistent pair (same snapshot-in-time). The API
// route `/api/trees/[treeId]/payload` deliberately bypasses this
// cache and hits the DB directly, so the client's revalidation fetch
// always gets ground truth and can detect staleness even though SSR
// served cached values.
function cachedTreeVersion(treeId: string) {
  return unstable_cache(
    async () => {
      const sv = serviceSupabase();
      const { data, error } = await (sv as unknown as {
        rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
      }).rpc("get_tree_version", { p_tree_id: treeId });
      if (error) throw error;
      return (data as string | null) ?? "";
    },
    [`tree-version:${treeId}`],
    { tags: [`tree:${treeId}`] }
  );
}

export const fetchTreeVersion = cache(async (treeId: string): Promise<string> => {
  const db = (await createSupabaseServerClient()) as unknown as SupabaseClient;
  const { data: allowed } = await (db as unknown as {
    rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown }>;
  }).rpc("is_tree_member", { t: treeId });
  if (!allowed) return "";
  return cachedTreeVersion(treeId)();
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
  death_date: string | null;
  alive: boolean | null;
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
