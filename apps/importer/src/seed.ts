import { SupabaseClient } from "@supabase/supabase-js";
import {
  LifeEvent,
  ParseResult,
  Person,
  Relation,
  RelationType,
} from "@familytree/hzb-parser";

// ─── Helpers ──────────────────────────────────────────────────────────

const BATCH = 500;

async function batched<T>(
  rows: T[],
  size: number,
  fn: (chunk: T[]) => Promise<void>
): Promise<void> {
  for (let i = 0; i < rows.length; i += size) {
    await fn(rows.slice(i, i + size));
  }
}

function genderFor(p: Person): "M" | "V" | "X" {
  if (p.gender === "M" || p.gender === "V") return p.gender;
  return "X";
}

function aliveFor(p: Person): boolean | null {
  if (p.alive === "J") return true;
  if (p.alive === "N") return false;
  return null;
}

function relationKindFor(t: RelationType): "partner" | "parent_child" | "lives_with" | "other" {
  if (t === 1 || t === 2) return "partner";
  if (t === 3) return "parent_child";
  if (t === 9) return "lives_with";
  return "other";
}

// ─── Tree lookup/create ───────────────────────────────────────────────

export async function upsertTree(
  db: SupabaseClient,
  name: string,
  ownerEmail: string
): Promise<{ treeId: string; ownerId: string }> {
  // Look up the auth user by email via the admin API.
  const { data: userList, error: listErr } =
    await db.auth.admin.listUsers({ page: 1, perPage: 200 });
  if (listErr) throw listErr;
  const user = userList.users.find(
    (u) => u.email?.toLowerCase() === ownerEmail.toLowerCase()
  );
  if (!user) {
    throw new Error(
      `No auth user found with email ${ownerEmail}. Create it in Supabase → Authentication → Users first.`
    );
  }

  // Re-use an existing tree with this name+owner if any (makes re-runs
  // idempotent); otherwise create.
  const { data: existing, error: selErr } = await db
    .from("trees")
    .select("id")
    .eq("owner_id", user.id)
    .eq("name", name)
    .maybeSingle();
  if (selErr) throw selErr;
  if (existing) return { treeId: existing.id, ownerId: user.id };

  const { data: created, error: insErr } = await db
    .from("trees")
    .insert({ name, owner_id: user.id })
    .select("id")
    .single();
  if (insErr) throw insErr;
  return { treeId: created!.id, ownerId: user.id };
}

// ─── Places ───────────────────────────────────────────────────────────

// The parser yields two places-shaped things:
//   1. PLAATSEN master rows with a source_id. These go in first, keyed
//      on (tree_id, source_id), so a re-run is idempotent.
//   2. Free-text birth/death/marriage place strings on persons and
//      relations. Many of these are identical to a PLAATSEN name — we
//      resolve them via a name lookup. Names that don't exist in
//      PLAATSEN (happens occasionally — user added freeform locales
//      like "Gorcumplein 8") get inserted with a null source_id so
//      FK columns on persons/relations can still point somewhere.
//
// Returns a name→uuid map used by upsertPersons / upsertRelations to
// populate the *_place_id columns.

export async function upsertPlaces(
  db: SupabaseClient,
  treeId: string,
  result: ParseResult
): Promise<Map<string, string>> {
  // 1. PLAATSEN master rows. The source can contain duplicate IDs;
  // Postgres upsert refuses to touch the same conflict key twice in
  // one statement, so dedupe by source_id first.
  const bySource = new Map<number, { tree_id: string; source_id: number; name: string }>();
  for (const p of result.places) {
    if (!p.name) continue;
    if (!bySource.has(p.id)) {
      bySource.set(p.id, { tree_id: treeId, source_id: p.id, name: p.name });
    }
  }
  const masterRows = Array.from(bySource.values());
  console.log(`places: upserting ${masterRows.length} master rows...`);
  await batched(masterRows, BATCH, async (chunk) => {
    const { error } = await db
      .from("places")
      .upsert(chunk, { onConflict: "tree_id,source_id" });
    if (error) throw error;
  });

  // 2. Fetch name→id for everything currently in the places table.
  let nameMap = await fetchPlaceIdsByName(db, treeId);

  // 3. Collect names referenced by persons / relations that aren't
  // represented yet. Insert them with null source_id.
  const referenced = new Set<string>();
  for (const p of result.persons) {
    if (p.birthPlace) referenced.add(p.birthPlace);
    if (p.deathPlace) referenced.add(p.deathPlace);
  }
  for (const r of result.relations) {
    if (r.marriagePlace) referenced.add(r.marriagePlace);
  }
  const missing: Array<{ tree_id: string; name: string }> = [];
  for (const name of referenced) {
    if (!nameMap.has(name)) missing.push({ tree_id: treeId, name });
  }
  if (missing.length > 0) {
    console.log(`places: inserting ${missing.length} name-only rows (no PLAATSEN source)...`);
    await batched(missing, BATCH, async (chunk) => {
      const { error } = await db.from("places").insert(chunk);
      if (error) throw error;
    });
    nameMap = await fetchPlaceIdsByName(db, treeId);
  }

  return nameMap;
}

async function fetchPlaceIdsByName(
  db: SupabaseClient,
  treeId: string
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const pageSize = 1000;
  let from = 0;
  while (true) {
    const { data, error } = await db
      .from("places")
      .select("id, name")
      .eq("tree_id", treeId)
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw error;
    if (!data || data.length === 0) break;
    for (const row of data) {
      const name = (row.name as string) || "";
      if (!name) continue;
      // Several master rows can share a name (different source_ids).
      // First-write-wins gives a deterministic pick — the lowest uuid.
      if (!out.has(name)) out.set(name, row.id as string);
    }
    if (data.length < pageSize) break;
    from += pageSize;
  }
  return out;
}

// ─── Persons ──────────────────────────────────────────────────────────

export async function upsertPersons(
  db: SupabaseClient,
  treeId: string,
  persons: Person[],
  placeMap: Map<string, string>
): Promise<Map<number, string>> {
  console.log(`persons: upserting ${persons.length}...`);
  const rows = persons.map((p) => ({
    tree_id: treeId,
    source_id: p.id,
    name: p.name,
    first_name: p.firstName,
    middle_name: p.middleName,
    surname: p.surname,
    nickname: p.nickname,
    gender: genderFor(p),
    birth_date: p.birth.decoded,
    birth_date_raw: p.birth.raw || null,
    birth_place_id: p.birthPlace ? placeMap.get(p.birthPlace) ?? null : null,
    death_date: p.death.decoded,
    death_date_raw: p.death.raw || null,
    death_place_id: p.deathPlace ? placeMap.get(p.deathPlace) ?? null : null,
    alive: aliveFor(p),
    notes: p.notes,
    is_placeholder: p.isPlaceholder,
  }));

  await batched(rows, BATCH, async (chunk) => {
    const { error } = await db
      .from("persons")
      .upsert(chunk, { onConflict: "tree_id,source_id" });
    if (error) throw error;
  });

  // Fetch back the id mapping (source_id → uuid) so we can rewrite
  // relation FKs. With ~13k rows we page through.
  return await fetchPersonIdMap(db, treeId);
}

async function fetchPersonIdMap(
  db: SupabaseClient,
  treeId: string
): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  const pageSize = 1000;
  let from = 0;
  while (true) {
    const { data, error } = await db
      .from("persons")
      .select("id, source_id")
      .eq("tree_id", treeId)
      .not("source_id", "is", null)
      .order("source_id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw error;
    if (!data || data.length === 0) break;
    for (const row of data) out.set(row.source_id as number, row.id as string);
    if (data.length < pageSize) break;
    from += pageSize;
  }
  return out;
}

// ─── Relations ────────────────────────────────────────────────────────

export async function upsertRelations(
  db: SupabaseClient,
  treeId: string,
  relations: Relation[],
  personMap: Map<number, string>,
  placeMap: Map<string, string>
): Promise<{ inserted: number; skipped: number }> {
  const rows: Array<Record<string, unknown>> = [];
  let skipped = 0;

  for (const r of relations) {
    const p1 = personMap.get(r.person1);
    const p2 = personMap.get(r.person2);
    if (!p1 || !p2) {
      skipped++;
      continue;
    }
    const kind = relationKindFor(r.type);
    // Canonicalize symmetric pairs so person1_id < person2_id — matches
    // the CHECK constraint we put on the table. Also prevents two rows
    // for the same partnership with flipped p1/p2 slipping past the
    // UNIQUE index.
    let person1_id = p1;
    let person2_id = p2;
    if (kind === "partner" || kind === "lives_with") {
      if (person1_id > person2_id) {
        [person1_id, person2_id] = [person2_id, person1_id];
      }
    }
    rows.push({
      tree_id: treeId,
      source_id: r.id,
      person1_id,
      person2_id,
      kind,
      marriage_flag: r.marriage === "H",
      // Ex-partner markers from the source: RELATIE=12 and/or
      // HUWELIJK="R" both mean the relationship ended (verified against
      // the real file: 9 rawType=12 rows, 28 marriage=R rows). Existing
      // DBs are covered by the 0037 backfill from divorce life_events;
      // this protects future re-imports.
      is_ended: r.rawType === "12" || r.marriage === "R",
      // The _raw column is the source of truth; the relations trigger
      // from 0021 re-computes marriage_date from it on every write.
      // We still set marriage_date explicitly so that a DB without the
      // trigger (e.g. fresh local dev before 0021 applied) has a
      // reasonable value instead of always-null.
      marriage_date: r.period.decoded,
      marriage_date_raw: r.period.raw || null,
      marriage_place_id: r.marriagePlace ? placeMap.get(r.marriagePlace) ?? null : null,
      notes: r.notes,
    });
  }

  // Dedupe within the batch by (tree_id, p1, p2, kind) — canonicalizing
  // symmetric kinds above can cause two source rows to collapse to one.
  const deduped = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    const k = `${row.person1_id}|${row.person2_id}|${row.kind}`;
    if (!deduped.has(k)) deduped.set(k, row);
  }
  const finalRows = Array.from(deduped.values());

  console.log(
    `relations: upserting ${finalRows.length} (skipped ${skipped} orphans, collapsed ${rows.length - finalRows.length} symmetric dupes)...`
  );

  await batched(finalRows, BATCH, async (chunk) => {
    const { error } = await db
      .from("relations")
      .upsert(chunk, { onConflict: "tree_id,source_id" });
    if (error) throw error;
  });

  return { inserted: finalRows.length, skipped };
}

// ─── Life events (VERMELDING) ─────────────────────────────────────────
//
// Writes one row per life event. Maps Haza integer FKs (PERSOON,
// RELATIE) to uuids via the person / relation source-id maps built
// during the earlier upsert phases. Place strings get resolved
// through the same placeMap used for persons, with a name-only
// fallback row created earlier if the string wasn't in PLAATSEN.
//
// Upsert on (tree_id, source_id) — idempotent, safe to re-run.

async function fetchRelationIdMap(
  db: SupabaseClient,
  treeId: string
): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  const pageSize = 1000;
  let from = 0;
  while (true) {
    const { data, error } = await db
      .from("relations")
      .select("id, source_id")
      .eq("tree_id", treeId)
      .not("source_id", "is", null)
      .order("source_id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw error;
    if (!data || data.length === 0) break;
    for (const row of data) out.set(row.source_id as number, row.id as string);
    if (data.length < pageSize) break;
    from += pageSize;
  }
  return out;
}

export async function upsertLifeEvents(
  db: SupabaseClient,
  treeId: string,
  events: LifeEvent[],
  personMap: Map<number, string>,
  placeMap: Map<string, string>
): Promise<{ inserted: number; skipped: number }> {
  const relationMap = await fetchRelationIdMap(db, treeId);
  const rows: Array<Record<string, unknown>> = [];
  let skipped = 0;
  for (const e of events) {
    const personUuid = e.personId !== null ? personMap.get(e.personId) ?? null : null;
    const relationUuid =
      e.relationId !== null ? relationMap.get(e.relationId) ?? null : null;
    // The life_events CHECK constraint requires at least one endpoint
    // to resolve. An event orphaned to both sides (person / relation
    // dropped during earlier dedup) can't be attached to anything, so
    // drop it rather than trip the constraint.
    if (!personUuid && !relationUuid) {
      skipped++;
      continue;
    }
    rows.push({
      tree_id: treeId,
      source_id: e.id,
      person_id: personUuid,
      relation_id: relationUuid,
      kind: e.kind,
      event_date: e.date.decoded,
      event_date_raw: e.date.raw || null,
      event_date_end: e.dateEnd.decoded,
      event_date_end_raw: e.dateEnd.raw || null,
      place_id: e.placeText ? placeMap.get(e.placeText) ?? null : null,
      place_text: e.placeText,
      area: e.area,
      house_number: e.houseNumber,
      profession: e.profession,
      residence: e.residence,
      specification: e.specification,
      age_at_event: e.ageAtEvent,
      is_primary: e.isPrimary,
      info: e.info,
    });
  }

  console.log(
    `life_events: upserting ${rows.length} (skipped ${skipped} orphans)...`
  );
  await batched(rows, BATCH, async (chunk) => {
    const { error } = await db
      .from("life_events")
      .upsert(chunk, { onConflict: "tree_id,source_id" });
    if (error) throw error;
  });

  return { inserted: rows.length, skipped };
}
