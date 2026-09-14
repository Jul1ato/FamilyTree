import { unstable_cache } from "next/cache";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { serviceSupabase } from "@/lib/supabase/service";
import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  PartnerRelationshipType,
  TreePayload,
  TreePerson,
  TreeRelation,
} from "./types";
import { avatarPublicUrl } from "./avatar-url";

// Shape the (slim) RPC returns, and the shape we normalize it into.
// The slim variant omits notes / birth_date_raw / death_date_raw — those
// are loaded lazily via get_person_details when the drawer opens.
// Relations ship as 8-tuples since migration 0044:
//   [person1_id, person2_id, kind, marriage_date, marriage_place_name,
//    end_date, end_place_name, relationship_type]
// with everything after `kind` always null for non-partner rows.
// end_date is "" (not null) when the relation ended but the date is
// unknown. Old DB functions may still return 3-, 5- or 6-tuples; the
// normalizer handles all via destructuring (missing slots read as
// `undefined`).
type RawRelationTuple =
  | [string, string, string]
  | [string, string, string, string | null, string | null]
  | [string, string, string, string | null, string | null, string | null]
  | [
      string,
      string,
      string,
      string | null,
      string | null,
      string | null,
      string | null,
      string | null,
    ];
type RawRpcResult = {
  persons: RawPersonRow[] | null;
  relations: RawRelationTuple[] | null;
};

export function normalizeTreePayload(raw: RawRpcResult | null): TreePayload {
  if (!raw) return { persons: [], relations: [] };

  const persons: TreePerson[] = (raw.persons ?? []).map((row) => {
    const name = row.name ?? "";
    const surname = row.surname ?? "";
    return {
      id: row.id,
      name,
      gender: (row.gender as "M" | "V" | "X" | null) ?? "X",
      nickname: row.nickname ?? "",
      firstName: row.first_name ?? "",
      middleName: row.middle_name ?? "",
      surname,
      birth: displayableDate(row.birth_date, null),
      birthRaw: null,
      birthPlace: row.birth_place_name ?? null,
      death: displayableDate(row.death_date, null),
      deathRaw: null,
      deathPlace: row.death_place_name ?? null,
      alive: (row.alive as boolean | null) ?? null,
      notes: null,
      isPlaceholder: !!row.is_placeholder,
      hidden: !!row.hidden,
      avatarPath: row.avatar_path ?? null,
      avatarUrl: avatarPublicUrl(row.avatar_path ?? null),
      // Precompute for the search hot path — one toLowerCase per person
      // instead of 26k per keystroke on a 13k tree.
      nameLower: name.toLowerCase(),
      surnameLower: surname.toLowerCase(),
      updatedAt: row.updated_at ?? "",
    };
  });

  const relations: TreeRelation[] = [];
  for (const tuple of raw.relations ?? []) {
    const [
      p1,
      p2,
      kindStr,
      marriageDate,
      marriagePlace,
      rawEndDate,
      endPlace,
      relationshipType,
    ] = tuple as [
      string,
      string,
      string,
      (string | null)?,
      (string | null)?,
      (string | null)?,
      (string | null)?,
      (string | null)?,
    ];
    let code: 1 | 3 | 9;
    if (kindStr === "partner") code = 1;
    else if (kindStr === "parent_child") code = 3;
    else if (kindStr === "lives_with") code = 9;
    else continue;
    // rawEndDate is `undefined` for legacy 3/5-tuples and `null` when the
    // relation hasn't ended — both mean "not ended". A non-null value
    // (including "") means ended; an undisplayable date degrades to ""
    // rather than dropping the ended flag.
    const endDate = rawEndDate == null ? null : displayableDate(rawEndDate, null) ?? "";
    relations.push([
      p1,
      p2,
      code,
      displayableDate(marriageDate ?? null, null),
      marriagePlace ?? null,
      endDate,
      endPlace ?? null,
      (relationshipType as PartnerRelationshipType | null | undefined) ?? null,
    ]);
  }

  return { persons, relations };
}

// Exported for the AI chat route, which needs the whole payload in one
// shot (no version negotiation — there is no client cache to compare
// against) built with the CALLER'S client, so RLS and the RPC's own
// hidden filter decide what the model may see.
export async function fetchRawPayload(
  db: SupabaseClient,
  treeId: string,
  includeHidden: boolean
): Promise<TreePayload> {
  const { data, error } = await (db as unknown as {
    rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
  }).rpc("get_tree_payload_slim", {
    p_tree_id: treeId,
    p_include_hidden: includeHidden,
  });
  if (error) throw error;
  return normalizeTreePayload(data as RawRpcResult | null);
}

// Bounded profile projection. Do not put hidden-inclusive profiles in IDB.
export async function fetchPersonPagePayload(db: SupabaseClient, treeId: string, personId: string, includeHidden: boolean): Promise<TreePayload> {
  const { data, error } = await db.rpc("get_person_page_payload", {
    p_tree_id: treeId, p_person_id: personId, p_include_hidden: includeHidden,
  });
  if (error) throw error;
  return normalizeTreePayload(data as RawRpcResult | null);
}

// Dedicated print projection: the same caller-owned RLS boundary, always
// excluding hidden people, without the viewer's avatar and place data.
export async function fetchPrintPayload(
  db: SupabaseClient,
  treeId: string
): Promise<TreePayload> {
  const { data, error } = await db.rpc("get_tree_print_payload", {
    p_tree_id: treeId,
  });
  if (error) throw error;
  return normalizeTreePayload(data as RawRpcResult | null);
}

// Server-side variant of the revalidation endpoint: the caller already
// has a Supabase client (e.g. the API route reusing the session cookie).
// Returns the current version, and the payload only if it has changed.
//
// includeHidden is routed straight through to the RPC; the RPC itself
// verifies can_manage_privacy() before honoring it, so passing `true`
// from an unprivileged caller is a no-op (returns the filtered payload).
// The `sinceVersion` short-circuit is skipped when includeHidden is set
// because the same tree version represents different content in the two
// modes — we never want a 204 to leave the caller staring at a stale
// filtered payload after they toggled "show hidden" on.
export async function fetchTreePayloadIfChanged(
  db: SupabaseClient,
  treeId: string,
  sinceVersion: string,
  includeHidden = false
): Promise<{ version: string; payload: TreePayload | null }> {
  const { data: versionData, error: versionErr } = await (db as unknown as {
    rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
  }).rpc("get_tree_version", { p_tree_id: treeId });
  if (versionErr) throw versionErr;
  const version = (versionData as string | null) ?? "";
  if (!includeHidden && version && version === sinceVersion) {
    return { version, payload: null };
  }
  const {data:snapshot,error:snapshotError}=await db.rpc('get_tree_payload_snapshot',{
    p_tree_id:treeId,p_include_hidden:includeHidden,
  });
  if(snapshotError)throw snapshotError;
  if(!snapshot?.version || !snapshot?.payload)throw new Error('snapshot_unavailable');
  return {version:snapshot.version,payload:normalizeTreePayload(snapshot.payload as RawRpcResult)};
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
  birth_place_name: string | null;
  death_date: string | null;
  death_place_name: string | null;
  alive: boolean | null;
  is_placeholder: boolean | null;
  hidden: boolean | null;
  avatar_path: string | null;
  updated_at: string | null;
};

// birth_date / death_date are populated by decode_haza_date (migration
// 0018), which produces YYYY, YYYY-MM, or YYYY-MM-DD depending on the
// precision available in the source. DD-MM-YYYY is still accepted in
// case a raw value arrives pre-formatted. Anything else — undecoded
// packed integers, partial ISO strings — is suppressed so the UI never
// prints gibberish.
export function displayableDate(
  decoded: string | null | undefined,
  raw: string | null | undefined
): string | null {
  const candidate = decoded ?? raw ?? null;
  if (!candidate) return null;
  const s = candidate.trim();
  if (!s) return null;
  if (/^\d{4}$/.test(s)) return s;
  if (/^\d{4}-\d{2}$/.test(s)) return s;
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

// Cached, service-role variant used by the dashboard so the "Open
// visual tree" button can point directly at /t/{id}/tree/{personId}
// without paying the /t/{id}/tree redirect round trip on every click.
// Tagged `dashboard:{id}` — mutations that add/remove persons already
// invalidate that tag, so the cached ID stays accurate. The result is
// tree-wide (not user-scoped), so a single shared cache entry is fine —
// but the helper verifies the caller's membership itself (isTreeMember)
// before touching the privileged read, so it can't leak even if a
// caller forgets its own gate.
export async function cachedDefaultFocusPersonId(
  treeId: string,
  userId: string
): Promise<string | null> {
  const { isTreeMember } = await import("@/lib/auth/member-gate");
  if (!(await isTreeMember(treeId, userId))) return null;
  return unstable_cache(
    async () => {
      const sv = serviceSupabase();
      const { data, error } = await (sv as unknown as {
        rpc: (
          fn: string,
          args: Record<string, unknown>
        ) => Promise<{ data: unknown; error: unknown }>;
      }).rpc("get_default_focus_person", { p_tree_id: treeId });
      if (error) throw error;
      return (data as string | null) ?? null;
    },
    [`default-focus:${treeId}`],
    { tags: [`dashboard:${treeId}`] }
  )();
}
