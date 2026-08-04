import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { GedcomDomain } from "@familytree/gedcom";
import { edgeKey } from "@familytree/gedcom";
import { normalizePlaceName } from "@/lib/db/place-resolver";
import {
  buildEventRows,
  buildPersonRows,
  buildPersonSourceRows,
  buildPlaceRows,
  buildRelationRows,
  buildSourceRows,
} from "./gedcom-rows";

// Bulk-seed a brand-new tree from a parsed GEDCOM file.
//
// Modelled on apps/importer/src/seed.ts, with one structural difference:
// that one has no sources step, because the CLI never had sources to
// insert. This one does.
//
// Runs under the service role, so RLS is bypassed and a 13k-person insert
// takes seconds instead of minutes. Every batch is preceded by a budget
// check: this runs inside a serverless function with a hard wall-clock
// ceiling, and being killed mid-seed is the one failure mode that leaves a
// half-built tree nobody asked for.

const BATCH = 500;
const PAGE = 1000;

/** Throws if the request has run out of time. Called before every batch. */
export type BudgetCheck = (phase: string) => void;

export interface GedcomSeedReport {
  placesInserted: number;
  personsInserted: number;
  relationsInserted: number;
  eventsInserted: number;
  sourcesInserted: number;
  personSourcesInserted: number;
  relationsOrphaned: number;
  relationsDeduped: number;
  eventsOrphaned: number;
  archivedFragments: number;
}

async function batched<T>(
  rows: T[],
  fn: (chunk: T[]) => Promise<void>,
  assertBudget: BudgetCheck,
  phase: string
): Promise<void> {
  for (let i = 0; i < rows.length; i += BATCH) {
    assertBudget(`${phase}[${i}]`);
    await fn(rows.slice(i, i + BATCH));
  }
}

export async function seedTreeFromGedcom(
  db: SupabaseClient,
  treeId: string,
  jobId: string,
  domain: GedcomDomain,
  assertBudget: BudgetCheck
): Promise<GedcomSeedReport> {
  const report: GedcomSeedReport = {
    placesInserted: 0,
    personsInserted: 0,
    relationsInserted: 0,
    eventsInserted: 0,
    sourcesInserted: 0,
    personSourcesInserted: 0,
    relationsOrphaned: 0,
    relationsDeduped: 0,
    eventsOrphaned: 0,
    archivedFragments: 0,
  };

  // ── places ────────────────────────────────────────────────────────
  //
  // First, because every other table's place FK points here. Upserted on
  // (tree_id, name) rather than inserted: the tree is new, so a conflict
  // can only come from two spellings that normalize to the same string,
  // and losing the whole batch over that would be absurd.
  const placeRows = buildPlaceRows(treeId, domain);
  report.placesInserted = placeRows.length;
  await batched(
    placeRows,
    async (chunk) => {
      const { error } = await db.from("places").upsert(chunk, { onConflict: "tree_id,name" });
      if (error) throw error;
    },
    assertBudget,
    "places"
  );
  const placeIdByName = await fetchPlaceIdMap(db, treeId);

  // ── persons ───────────────────────────────────────────────────────
  const personRows = buildPersonRows(treeId, domain.persons);
  report.personsInserted = personRows.length;
  await batched(
    personRows,
    async (chunk) => {
      const { error } = await db
        .from("persons")
        .upsert(chunk, { onConflict: "tree_id,source_id" });
      if (error) throw error;
    },
    assertBudget,
    "persons"
  );

  const personIdBySourceId = await fetchIdMap(db, "persons", treeId);
  const personIdByXref = new Map<string, string>();
  for (const p of domain.persons) {
    const id = personIdBySourceId.get(p.order);
    if (id) personIdByXref.set(p.xref, id);
  }

  // Place FKs, in a second pass: they need ids from both inserts above.
  assertBudget("person-places");
  const personPlaceUpdates = domain.persons
    .map((p) => {
      const id = personIdByXref.get(p.xref);
      const birth = p.birthPlace ? placeIdByName.get(normalizePlaceName(p.birthPlace)) : null;
      const death = p.deathPlace ? placeIdByName.get(normalizePlaceName(p.deathPlace)) : null;
      if (!id || (!birth && !death)) return null;
      return { id, tree_id: treeId, birth_place_id: birth ?? null, death_place_id: death ?? null };
    })
    .filter((r): r is NonNullable<typeof r> => r !== null);
  await batched(
    personPlaceUpdates,
    async (chunk) => {
      // Upsert on the primary key: an update-per-row would be one round
      // trip per person, which is minutes on a real tree.
      const { error } = await db.from("persons").upsert(chunk, { onConflict: "id" });
      if (error) throw error;
    },
    assertBudget,
    "person-places"
  );

  // ── relations ─────────────────────────────────────────────────────
  const built = buildRelationRows(treeId, domain.edges, personIdByXref);
  report.relationsInserted = built.rows.length;
  report.relationsOrphaned = built.orphaned;
  report.relationsDeduped = built.deduped;

  const relationRows = built.rows.map((r, i) => {
    const edge = built.sourceEdges[i];
    return {
      ...r,
      marriage_place_id: edge?.marriagePlace
        ? (placeIdByName.get(normalizePlaceName(edge.marriagePlace)) ?? null)
        : null,
      end_place_id: edge?.endPlace
        ? (placeIdByName.get(normalizePlaceName(edge.endPlace)) ?? null)
        : null,
    };
  });

  await batched(
    relationRows,
    async (chunk) => {
      const { error } = await db
        .from("relations")
        .upsert(chunk, { onConflict: "tree_id,source_id" });
      if (error) throw error;
    },
    assertBudget,
    "relations"
  );

  const relationIdBySourceId = await fetchIdMap(db, "relations", treeId);
  const relationIdByKey = new Map<string, string>();
  for (const [key, index] of built.keyToIndex) {
    const id = relationIdBySourceId.get(index + 1);
    if (id) relationIdByKey.set(key, id);
  }

  // ── life events ───────────────────────────────────────────────────
  const events = buildEventRows(treeId, domain.events, personIdByXref, relationIdByKey);
  report.eventsInserted = events.rows.length;
  report.eventsOrphaned = events.orphaned;

  const eventRows = events.rows.map((e) => {
    const placeId = e.place_text ? (placeIdByName.get(e.place_text) ?? null) : null;
    return {
      ...e,
      place_id: placeId,
      // The text is kept only when it did not resolve to a row, mirroring
      // how the rest of the app treats the place_id / place_text pair.
      place_text: placeId ? "" : e.place_text,
    };
  });
  await batched(
    eventRows,
    async (chunk) => {
      const { error } = await db
        .from("life_events")
        .upsert(chunk, { onConflict: "tree_id,source_id" });
      if (error) throw error;
    },
    assertBudget,
    "life_events"
  );

  // ── sources ───────────────────────────────────────────────────────
  const sourceRows = buildSourceRows(treeId, domain);
  report.sourcesInserted = sourceRows.length;
  await batched(
    sourceRows,
    async (chunk) => {
      const { error } = await db
        .from("sources")
        .upsert(chunk, { onConflict: "tree_id,source_id" });
      if (error) throw error;
    },
    assertBudget,
    "sources"
  );

  const sourceIdBySourceId = await fetchIdMap(db, "sources", treeId);
  const sourceIdByXref = new Map<string, string>();
  domain.sources.forEach((s, i) => {
    const id = sourceIdBySourceId.get(i + 1);
    if (id) sourceIdByXref.set(s.xref, id);
  });

  const personSourceRows = buildPersonSourceRows(domain, personIdByXref, sourceIdByXref);
  report.personSourcesInserted = personSourceRows.length;
  await batched(
    personSourceRows,
    async (chunk) => {
      const { error } = await db
        .from("person_sources")
        .upsert(chunk, { onConflict: "person_id,source_id" });
      if (error) throw error;
    },
    assertBudget,
    "person_sources"
  );

  // ── archive ───────────────────────────────────────────────────────
  //
  // The xref↔row map plus every unmapped leftover. This is what lets an
  // export put a vendor's `_UID` back on the record it came from, and what
  // answers "what did the file actually say about this person" a year from
  // now.
  const archiveRows: Array<Record<string, unknown>> = [];
  const fragmentByXref = new Map<string, string[]>();
  for (const f of domain.fragments) {
    if (!f.xref) continue;
    const list = fragmentByXref.get(`${f.recordType}|${f.xref}`) ?? [];
    list.push(f.raw);
    fragmentByXref.set(`${f.recordType}|${f.xref}`, list);
  }

  for (const p of domain.persons) {
    const id = personIdByXref.get(p.xref);
    if (!id) continue;
    const raw = (fragmentByXref.get(`INDI|${p.xref}`) ?? []).join("\n");
    archiveRows.push({
      tree_id: treeId,
      job_id: jobId,
      record_type: "INDI",
      xref: p.xref.slice(0, 64),
      entity_table: "persons",
      entity_id: id,
      // null means "fully mapped" — the bucket file is the byte-perfect
      // archive, so storing mapped data again here would be dead weight.
      raw: raw ? raw.slice(0, 200_000) : null,
    });
  }
  for (const e of domain.edges) {
    const id = relationIdByKey.get(edgeKey(e.kind, e.p1, e.p2));
    if (!id || !e.famXref) continue;
    const raw = (fragmentByXref.get(`FAM|${e.famXref}`) ?? []).join("\n");
    archiveRows.push({
      tree_id: treeId,
      job_id: jobId,
      record_type: "FAM",
      xref: e.famXref.slice(0, 64),
      entity_table: "relations",
      entity_id: id,
      raw: raw ? raw.slice(0, 200_000) : null,
    });
  }
  report.archivedFragments = archiveRows.filter((r) => r.raw !== null).length;

  await batched(
    archiveRows,
    async (chunk) => {
      const { error } = await db.from("import_records").insert(chunk);
      if (error) throw error;
    },
    assertBudget,
    "import_records"
  );

  return report;
}

/**
 * Post-seed count verification.
 *
 * Compared against the rows we actually SENT, not against what the parser
 * found: place normalization, canonical-pair dedupe and orphan skips all
 * make the parsed counts the wrong comparand, and a check against the
 * wrong number is worse than no check — it fails on healthy imports until
 * somebody deletes it.
 */
export async function verifyCounts(
  db: SupabaseClient,
  treeId: string,
  report: GedcomSeedReport
): Promise<string | null> {
  const checks: Array<[string, number]> = [
    ["places", report.placesInserted],
    ["persons", report.personsInserted],
    ["relations", report.relationsInserted],
    ["life_events", report.eventsInserted],
    ["sources", report.sourcesInserted],
  ];

  for (const [table, expected] of checks) {
    const { count, error } = await db
      .from(table)
      .select("id", { count: "exact", head: true })
      .eq("tree_id", treeId);
    if (error) return `${table}: count query failed (${error.message})`;
    if ((count ?? -1) !== expected) {
      return `${table}: expected ${expected} rows, found ${count ?? "null"}`;
    }
  }
  return null;
}

/** source_id → uuid, paged so a 13k-row tree is not one giant response. */
async function fetchIdMap(
  db: SupabaseClient,
  table: string,
  treeId: string
): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  let from = 0;
  for (;;) {
    const { data, error } = await db
      .from(table)
      .select("id, source_id")
      .eq("tree_id", treeId)
      .not("source_id", "is", null)
      .order("source_id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    if (!data || data.length === 0) break;
    for (const row of data) out.set(row.source_id as number, row.id as string);
    if (data.length < PAGE) break;
    from += PAGE;
  }
  return out;
}

async function fetchPlaceIdMap(
  db: SupabaseClient,
  treeId: string
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  let from = 0;
  for (;;) {
    const { data, error } = await db
      .from("places")
      .select("id, name")
      .eq("tree_id", treeId)
      .order("name", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    if (!data || data.length === 0) break;
    for (const row of data) out.set(row.name as string, row.id as string);
    if (data.length < PAGE) break;
    from += PAGE;
  }
  return out;
}
