import { SupabaseClient } from "@supabase/supabase-js";
import {
  HazaDate,
  LifeEvent,
  ParseResult,
  Person,
  Relation,
  RelationType,
  partnerRelationshipTypeFor,
  relationshipTypeRaw,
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

function relationKindFor(t: RelationType): "partner" | "parent_child" | "other" {
  // RELATIE=9 ("woont samen met") used to map to its own DB kind
  // (lives_with), which the app then rendered as a read-only partner —
  // it could never be edited into a marriage. It is now a normal partner
  // row typed 'living_together' via partnerRelationshipTypeFor below.
  if (t === 1 || t === 2 || t === 9) return "partner";
  if (t === 3) return "parent_child";
  return "other";
}

// A couple recorded under both RELATIE=1 (married) and RELATIE=9
// (samenwonend) — e.g. cohabiting before the wedding — collapses to one
// partner row per (p1, p2) below. Prefer whichever row carries marriage
// evidence so a real marriage never loses to an earlier cohabitation
// record.
function hasMarriageEvidence(row: Record<string, unknown>): boolean {
  return (
    row.marriage_flag === true ||
    row.relationship_type === "married" ||
    row.relationship_type === "church_married" ||
    Boolean(row.marriage_date_raw)
  );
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

// Places are identified by name. The PLAATSEN master table in the .hzb
// has no ID column at all (its first column is PLAATS, the name), so
// there is no source_id to key on — an earlier version read a
// non-existent ID column, gave every row the id 0, and the upsert kept
// exactly one of the 2,533 places.
//
// We therefore merge two name sources — the PLAATSEN master list and the
// free-text birth/death/marriage strings on persons and relations — and
// insert whatever isn't in the table yet. Matching on name makes re-runs
// idempotent without a source_id.
//
// Returns a name→uuid map used by upsertPersons / upsertRelations to
// populate the *_place_id columns.

export async function upsertPlaces(
  db: SupabaseClient,
  treeId: string,
  result: ParseResult
): Promise<Map<string, string>> {
  let nameMap = await fetchPlaceIdsByName(db, treeId);

  const wanted = new Set<string>();
  for (const p of result.places) {
    if (p.name) wanted.add(p.name);
  }
  for (const p of result.persons) {
    if (p.birthPlace) wanted.add(p.birthPlace);
    if (p.deathPlace) wanted.add(p.deathPlace);
  }
  for (const r of result.relations) {
    if (r.marriagePlace) wanted.add(r.marriagePlace);
  }

  const missing: Array<{ tree_id: string; name: string }> = [];
  for (const name of wanted) {
    if (!nameMap.has(name)) missing.push({ tree_id: treeId, name });
  }
  console.log(
    `places: ${wanted.size} distinct names in source, ${missing.length} not yet in the tree...`
  );
  if (missing.length > 0) {
    // upsert, not insert: since 0052 a name is unique within a tree, and
    // this command can run against a tree people are using. Someone
    // adding the same town in the web app between our read and this write
    // would otherwise raise 23505 and abort the import at step 3 of 7,
    // leaving places written and everyone else untouched. Their row is
    // the row we wanted, so skipping it is the whole fix — the re-read
    // below picks it up.
    await batched(missing, BATCH, async (chunk) => {
      const { error } = await db
        .from("places")
        .upsert(chunk, { onConflict: "tree_id,name", ignoreDuplicates: true });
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
      // Since 0052 a name is unique within a tree, so this map has at
      // most one candidate per key. The first-write-wins guard stays as
      // a cheap belt-and-braces: ordering by id keeps the pick
      // deterministic even against a database predating that index.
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

// Everything we know about how (and where) a relationship ended, keyed
// by the source RELATIE.ID. Three independent signals in the .hzb, in
// priority order:
//
//   1. RELATIE.PERIODETOT — the end date on the relation row itself
//      (68 rows in the real file).
//   2. a scheiding event, VERMELDING soort 29 (78 rows, 59 dated, 15
//      with a place, one naming the court).
//   3. a relatie-einde event, VERMELDING soort 30 (9 rows).
//
// Crucially this is the ONLY thing that marks a relation as ended.
// RELATIE=12 (LAT) and HUWELIJK='R' (informal relationship) describe
// what the relationship *is*, not that it stopped; treating them as end
// markers ended 22 live relationships and still missed every real
// divorce that had no PERIODETOT.
export interface RelationEndInfo {
  date: HazaDate | null;
  placeText: string;
}

export function buildRelationEndInfo(
  result: ParseResult
): Map<number, RelationEndInfo> {
  const out = new Map<number, RelationEndInfo>();

  const put = (id: number, date: HazaDate | null, placeText: string) => {
    const existing = out.get(id);
    if (!existing) {
      out.set(id, { date, placeText });
      return;
    }
    // Fill-only merge: never let a later, weaker signal overwrite a
    // date or place we already have.
    if (!existing.date?.raw && date?.raw) existing.date = date;
    if (!existing.placeText && placeText) existing.placeText = placeText;
  };

  for (const r of result.relations) {
    if (r.periodEnd.raw) put(r.id, r.periodEnd, "");
  }
  // Earliest divorce first, so a relation with several rows takes the
  // first one — same rule as the 0037 / 0044 SQL backfills.
  const divorces = result.events
    .filter((e) => e.kind === "divorce" && e.relationId !== null)
    .sort((a, b) => (a.date.decoded ?? "9999").localeCompare(b.date.decoded ?? "9999"));
  for (const e of divorces) put(e.relationId!, e.date, e.placeText);
  for (const e of result.relationEnds) put(e.relationId, e.date, e.placeText);

  return out;
}

export async function upsertRelations(
  db: SupabaseClient,
  treeId: string,
  relations: Relation[],
  personMap: Map<number, string>,
  placeMap: Map<string, string>,
  endInfo: Map<number, RelationEndInfo> = new Map()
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
    if (kind === "partner") {
      if (person1_id > person2_id) {
        [person1_id, person2_id] = [person2_id, person1_id];
      }
    }
    // An ending is only ever asserted by hard evidence — see
    // buildRelationEndInfo.
    const ended = endInfo.get(r.id) ?? null;
    const endPlaceId = ended?.placeText
      ? placeMap.get(ended.placeText) ?? null
      : null;
    rows.push({
      tree_id: treeId,
      source_id: r.id,
      person1_id,
      person2_id,
      kind,
      marriage_flag: r.marriage === "H",
      is_ended: ended !== null,
      // The _raw column is the source of truth; the relations trigger
      // from 0021 re-computes marriage_date from it on every write.
      // We still set marriage_date explicitly so that a DB without the
      // trigger (e.g. fresh local dev before 0021 applied) has a
      // reasonable value instead of always-null.
      marriage_date: r.period.decoded,
      marriage_date_raw: r.period.raw || null,
      marriage_place_id: r.marriagePlace ? placeMap.get(r.marriagePlace) ?? null : null,
      end_date: ended?.date?.decoded ?? null,
      end_date_raw: ended?.date?.raw || null,
      end_place_id: endPlaceId,
      end_place_text: endPlaceId ? "" : ended?.placeText ?? "",
      relationship_type: partnerRelationshipTypeFor(r.rawType, r.marriage),
      relationship_type_raw: relationshipTypeRaw(r.rawType, r.marriage),
      notes: r.notes,
    });
  }

  // Dedupe within the batch by (tree_id, p1, p2, kind) — canonicalizing
  // partner rows above can cause two source rows (e.g. RELATIE=9 then
  // RELATIE=1 for the same couple) to collapse to one. Prefer the row
  // with marriage evidence over first-wins so a marriage never loses to
  // an earlier cohabitation record.
  const deduped = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    const k = `${row.person1_id}|${row.person2_id}|${row.kind}`;
    const existing = deduped.get(k);
    if (!existing || (!hasMarriageEvidence(existing) && hasMarriageEvidence(row))) {
      deduped.set(k, row);
    }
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
