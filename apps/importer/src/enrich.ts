#!/usr/bin/env node
//
// Backfill an already-imported tree from the original .hzb, without
// re-seeding it.
//
// The tree in production was imported by an earlier version of the
// parser that dropped or mislabeled a lot of what the source actually
// contains: relationship types, relationship end dates and places,
// manner-of-death events, stillbirths, marriage witnesses, church
// weddings (filed as banns), and free-text memos stored as unresolved
// "offset:length" pointers. Re-importing would be the wrong tool — it
// would overwrite every edit made in the app since. So this walks the
// same file and proposes *additive* changes only.
//
// Rules, in order of importance:
//
//   1. Nothing is ever deleted, and no populated field is overwritten.
//      Every proposal in the "fill" category requires the DB slot to be
//      null / '' / false. Writes are per-row partial `.update()` calls,
//      never whole-row upserts, so a column this tool doesn't mention
//      cannot be touched.
//   2. Corrections — the two cases where the earlier import wrote a
//      demonstrably wrong value — are printed individually in the dry
//      run before anything is applied.
//   3. `is_ended` rows the old importer set from RELATIE=12 / HUWELIJK=R
//      (which mean "LAT relationship" and "informal relationship", not
//      "over") are only ever *reported*, unless you additionally pass
//      --fix-misended. Even then, a relation carrying any end date is
//      left alone — that date could have been typed by a human.
//   4. Re-running proposes zero changes.
//
// Usage:
//   pnpm --filter @familytree/importer enrich -- \
//     --file <backup.hzb> --tree-id <uuid> [--apply] [--fix-misended] [--limit N]
//
// Default is a dry run: it prints the full report and writes nothing.

import { resolve } from "node:path";
import {
  parseHzbFile,
  partnerRelationshipTypeFor,
  relationshipTypeRaw,
  type LifeEvent,
  type ParseResult,
  type PartnerRelationshipType,
} from "@familytree/hzb-parser";
import { SupabaseClient } from "@supabase/supabase-js";
import { loadEnv } from "./env.js";
import { serviceClient } from "./supabase.js";
import { buildRelationEndInfo } from "./seed.js";

loadEnv();

const BATCH = 500;

// ─── Args ─────────────────────────────────────────────────────────────

interface Args {
  file: string;
  treeId: string;
  apply: boolean;
  fixMisended: boolean;
  limit: number;
}

function parseArgs(argv: string[]): Args {
  const args: Record<string, string> = {};
  let apply = false;
  let fixMisended = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--file") args.file = argv[++i];
    else if (a === "--tree-id") args.treeId = argv[++i];
    else if (a === "--limit") args.limit = argv[++i];
    else if (a === "--apply") apply = true;
    else if (a === "--fix-misended") fixMisended = true;
    else {
      console.error(`unknown argument: ${a}`);
      usage();
    }
  }
  const file = args.file || process.env.HZB_SAMPLE_PATH || "";
  if (!file) usage("--file (or HZB_SAMPLE_PATH) is required");
  if (!args.treeId) usage("--tree-id is required");
  const limit = args.limit ? Number(args.limit) : Number.POSITIVE_INFINITY;
  if (!Number.isFinite(limit) && args.limit) usage("--limit must be a number");
  return { file: resolve(file), treeId: args.treeId, apply, fixMisended, limit };
}

function usage(message?: string): never {
  if (message) console.error(`error: ${message}\n`);
  console.error(
    "Usage: enrich --file <backup.hzb> --tree-id <uuid> [--apply] [--fix-misended] [--limit N]\n" +
      "\n" +
      "  --apply         actually write the proposals (default: dry run)\n" +
      "  --fix-misended  also clear is_ended on relations the old importer\n" +
      "                  wrongly ended, when they carry no end date\n" +
      "  --limit N       cap the number of writes per category"
  );
  process.exit(1);
}

// ─── DB row shapes ────────────────────────────────────────────────────

interface DbRelation {
  id: string;
  source_id: number | null;
  kind: string;
  is_ended: boolean;
  end_date: string | null;
  end_date_raw: string | null;
  end_place_id: string | null;
  end_place_text: string;
  relationship_type: PartnerRelationshipType | null;
  relationship_type_raw: string | null;
}

interface DbEvent {
  id: string;
  source_id: number | null;
  kind: string;
  specification: string;
  info: string;
}

// ─── Proposals ────────────────────────────────────────────────────────

interface RelationUpdate {
  id: string;
  sourceId: number;
  patch: Record<string, unknown>;
  reasons: string[];
  // A place name that has no `places` row yet. Creating it is a write,
  // so the apply pass does it and folds the resulting FK into the patch.
  endPlaceName?: string;
}

interface EventUpdate {
  id: string;
  sourceId: number;
  patch: Record<string, unknown>;
  reasons: string[];
}

interface Report {
  relationFills: RelationUpdate[];
  relationMisended: RelationUpdate[];
  eventInserts: Array<Record<string, unknown>>;
  eventUpdates: EventUpdate[];
  unexpectedKindChanges: Array<{ sourceId: number; from: string; to: string }>;
  burialDatedPersons: number[];
  missingRelations: number;
  missingPersons: number;
  placesCreated: string[];
  // Carried through to the apply pass so newly created places land in
  // the same name→uuid cache the planner already built.
  places: PlaceResolver;
}

// Kind corrections we are willing to apply. Both are cases where the
// earlier parser filed a row under a kind that did not exist yet:
//   soort 27 "huwelijk kerk" → filed as marriage_banns (soort 24/25),
//   soort 31 "huwelijksgetuige" → fell through to the `other` bucket.
// Anything else is reported and left alone, because it could be a kind
// a human deliberately chose in the app.
const ALLOWED_KIND_RETYPES = new Set([
  "marriage_banns>church_wedding",
  "other>marriage_witness",
]);

const MEMO_POINTER_RE = /^\d+:\d+$/;

// ─── Paged reads ──────────────────────────────────────────────────────

async function fetchAll<T>(
  db: SupabaseClient,
  table: string,
  columns: string,
  treeId: string
): Promise<T[]> {
  const out: T[] = [];
  const pageSize = 1000;
  let from = 0;
  for (;;) {
    const { data, error } = await db
      .from(table)
      .select(columns)
      .eq("tree_id", treeId)
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw error;
    const rows = (data ?? []) as unknown as T[];
    out.push(...rows);
    if (rows.length < pageSize) break;
    from += pageSize;
  }
  return out;
}

// ─── Place resolution ─────────────────────────────────────────────────
//
// Mirrors resolveOrCreatePlace in the web app: case-insensitive match
// within the tree, insert when the name is new, tolerate losing the race
// to a concurrent writer. Planning only ever looks things up — a name
// with no row yet is noted, listed in the dry run, and actually inserted
// by the apply pass.

class PlaceResolver {
  private byLower = new Map<string, string>();
  private created: string[] = [];

  constructor(rows: Array<{ id: string; name: string }>) {
    for (const row of rows) {
      const key = (row.name ?? "").trim().toLowerCase();
      if (key && !this.byLower.has(key)) this.byLower.set(key, row.id);
    }
  }

  lookup(name: string): string | null {
    return this.byLower.get(name.trim().toLowerCase()) ?? null;
  }

  // Only called from the apply pass — planning never writes.
  async create(
    db: SupabaseClient,
    treeId: string,
    name: string
  ): Promise<string | null> {
    const trimmed = name.trim();
    if (!trimmed) return null;
    const hit = this.lookup(trimmed);
    if (hit) return hit;
    const { data, error } = await db
      .from("places")
      .insert({ tree_id: treeId, name: trimmed })
      .select("id")
      .single();
    if (!error && data) {
      const id = (data as { id: string }).id;
      this.byLower.set(trimmed.toLowerCase(), id);
      return id;
    }

    // 23505 = places_tree_name_uniq (0052). Our map was built once at the
    // start of the run, so someone editing the tree in the web app while
    // the enricher works through it can create this name first. The row
    // exists and is the one we wanted — read it back instead of dropping
    // the enrichment on the floor.
    if ((error as { code?: string } | null)?.code === "23505") {
      const { data: found } = await db
        .from("places")
        .select("id")
        .eq("tree_id", treeId)
        .eq("name", trimmed)
        .limit(1)
        .maybeSingle();
      if (found) {
        const id = (found as { id: string }).id;
        this.byLower.set(trimmed.toLowerCase(), id);
        return id;
      }
    }

    console.error(`  ! could not create place "${trimmed}": ${error?.message}`);
    return null;
  }

  noteMissing(name: string): void {
    this.created.push(name.trim());
  }

  get createdNames(): string[] {
    return [...new Set(this.created)];
  }
}

// ─── Planning ─────────────────────────────────────────────────────────

async function plan(
  db: SupabaseClient,
  treeId: string,
  result: ParseResult
): Promise<Report> {
  const report: Report = {
    relationFills: [],
    relationMisended: [],
    eventInserts: [],
    eventUpdates: [],
    unexpectedKindChanges: [],
    burialDatedPersons: [],
    missingRelations: 0,
    missingPersons: 0,
    placesCreated: [],
    places: new PlaceResolver([]),
  };

  console.log("reading current tree state...");
  const [dbRelations, dbEvents, dbPersons, dbPlaces] = await Promise.all([
    fetchAll<DbRelation>(
      db,
      "relations",
      "id, source_id, kind, is_ended, end_date, end_date_raw, end_place_id, end_place_text, relationship_type, relationship_type_raw",
      treeId
    ),
    fetchAll<DbEvent>(db, "life_events", "id, source_id, kind, specification, info", treeId),
    fetchAll<{ id: string; source_id: number | null }>(db, "persons", "id, source_id", treeId),
    fetchAll<{ id: string; name: string }>(db, "places", "id, name", treeId),
  ]);
  console.log(
    `  relations=${dbRelations.length} life_events=${dbEvents.length} persons=${dbPersons.length} places=${dbPlaces.length}`
  );

  const relationBySource = new Map<number, DbRelation>();
  for (const r of dbRelations) {
    if (r.source_id !== null) relationBySource.set(r.source_id, r);
  }
  const personUuidBySource = new Map<number, string>();
  for (const p of dbPersons) {
    if (p.source_id !== null) personUuidBySource.set(p.source_id, p.id);
  }
  const eventBySource = new Map<number, DbEvent>();
  for (const e of dbEvents) {
    if (e.source_id !== null) eventBySource.set(e.source_id, e);
  }
  const places = new PlaceResolver(dbPlaces);

  // ── Relations ───────────────────────────────────────────────────────

  const endInfo = buildRelationEndInfo(result);

  for (const r of result.relations) {
    const db_ = relationBySource.get(r.id);
    if (!db_) {
      report.missingRelations++;
      continue;
    }

    const patch: Record<string, unknown> = {};
    const reasons: string[] = [];
    let endPlaceName: string | undefined;
    const ended = endInfo.get(r.id) ?? null;

    if (ended) {
      if (!db_.is_ended) {
        patch.is_ended = true;
        reasons.push("is_ended ← source has an end date / scheiding event");
      }
      // Fill-only: an end date already in the DB stays, whatever it says.
      if (!db_.end_date_raw && !db_.end_date && ended.date?.raw) {
        patch.end_date_raw = ended.date.raw;
        reasons.push(`end_date ← ${ended.date.decoded ?? ended.date.raw}`);
      }
      if (!db_.end_place_id && db_.end_place_text === "" && ended.placeText) {
        const existing = places.lookup(ended.placeText);
        if (existing) {
          patch.end_place_id = existing;
          reasons.push(`end_place ← ${ended.placeText}`);
        } else {
          // The places row doesn't exist yet. Creating it is a write, so
          // it waits for the apply pass; endPlaceName carries the intent.
          places.noteMissing(ended.placeText);
          endPlaceName = ended.placeText;
          reasons.push(`end_place ← ${ended.placeText} (new places row)`);
        }
      }
    }

    const type = partnerRelationshipTypeFor(r.rawType, r.marriage);
    if (type && db_.relationship_type === null) {
      patch.relationship_type = type;
      const label = result.relationTypeLabels[r.rawType.trim()];
      reasons.push(
        `relationship_type ← ${type}` + (label ? ` ("${label}")` : "")
      );
    }
    // Provenance rides along with a real change. On its own it isn't
    // worth a write — otherwise all 22k relations, parent-child rows
    // included, would each cost a round-trip to record "RELATIE=3".
    if (Object.keys(patch).length > 0 && !db_.relationship_type_raw) {
      patch.relationship_type_raw = relationshipTypeRaw(r.rawType, r.marriage);
    }

    if (Object.keys(patch).length > 0 || endPlaceName) {
      report.relationFills.push({
        id: db_.id,
        sourceId: r.id,
        patch,
        reasons,
        endPlaceName,
      });
    }

    // Misended: the DB says this relation ended, the source has no
    // evidence at all, and it matches the old buggy rule. Only ever
    // proposed for rows with no end date whatsoever.
    const matchedOldRule = r.rawType === "12" || r.marriage === "R";
    if (
      db_.is_ended &&
      !ended &&
      matchedOldRule &&
      !db_.end_date_raw &&
      !db_.end_date
    ) {
      report.relationMisended.push({
        id: db_.id,
        sourceId: r.id,
        patch: { is_ended: false },
        reasons: [
          `is_ended → false (RELATIE=${r.rawType || "-"} HUWELIJK=${r.marriage || "-"}` +
            " means LAT / informal, not ended; no end date on record)",
        ],
      });
    }
  }

  // ── Life events ─────────────────────────────────────────────────────

  const relationUuidBySource = new Map<number, string>();
  for (const [sourceId, row] of relationBySource) relationUuidBySource.set(sourceId, row.id);

  for (const e of result.events) {
    const db_ = eventBySource.get(e.id);
    if (!db_) {
      const row = eventInsertRow(e, treeId, personUuidBySource, relationUuidBySource, places);
      if (row) report.eventInserts.push(row);
      continue;
    }

    const patch: Record<string, unknown> = {};
    const reasons: string[] = [];

    if (db_.kind !== e.kind) {
      const transition = `${db_.kind}>${e.kind}`;
      if (ALLOWED_KIND_RETYPES.has(transition)) {
        patch.kind = e.kind;
        reasons.push(`kind ${db_.kind} → ${e.kind} (source SOORT says so)`);
      } else {
        report.unexpectedKindChanges.push({
          sourceId: e.id,
          from: db_.kind,
          to: e.kind,
        });
      }
    }
    // The old parser stored VERMELDING.INFO's memo pointer verbatim.
    if (MEMO_POINTER_RE.test(db_.info.trim()) && e.info) {
      patch.info = e.info;
      reasons.push(`info ← resolved memo ("${truncate(e.info, 48)}")`);
    }
    // Fill-only: a specification typed in the app is never overwritten.
    if (db_.specification.trim() === "" && e.specification) {
      patch.specification = e.specification;
      reasons.push(`specification ← ${e.specification}`);
    }

    if (Object.keys(patch).length > 0) {
      report.eventUpdates.push({ id: db_.id, sourceId: e.id, patch, reasons });
    }
  }

  for (const p of result.persons) {
    if (p.deathDateIsBurial) report.burialDatedPersons.push(p.id);
    if (!personUuidBySource.has(p.id)) report.missingPersons++;
  }

  report.placesCreated = places.createdNames;
  report.places = places;
  return report;
}

function eventInsertRow(
  e: LifeEvent,
  treeId: string,
  personUuidBySource: Map<number, string>,
  relationUuidBySource: Map<number, string>,
  places: PlaceResolver
): Record<string, unknown> | null {
  const personUuid = e.personId !== null ? personUuidBySource.get(e.personId) ?? null : null;
  const relationUuid =
    e.relationId !== null ? relationUuidBySource.get(e.relationId) ?? null : null;
  // Same CHECK constraint as the seeder: an event must attach to
  // something.
  if (!personUuid && !relationUuid) return null;
  const placeId = e.placeText ? places.lookup(e.placeText) : null;
  return {
    tree_id: treeId,
    source_id: e.id,
    person_id: personUuid,
    relation_id: relationUuid,
    kind: e.kind,
    event_date: e.date.decoded,
    event_date_raw: e.date.raw || null,
    event_date_end: e.dateEnd.decoded,
    event_date_end_raw: e.dateEnd.raw || null,
    place_id: placeId,
    place_text: placeId ? "" : e.placeText,
    area: e.area,
    house_number: e.houseNumber,
    profession: e.profession,
    residence: e.residence,
    specification: e.specification,
    age_at_event: e.ageAtEvent,
    is_primary: e.isPrimary,
    info: e.info,
  };
}

function truncate(s: string, n: number): string {
  return s.length <= n ? s : `${s.slice(0, n - 1)}…`;
}

// ─── Report ───────────────────────────────────────────────────────────

function printReport(report: Report, args: Args): void {
  const line = (s = "") => console.log(s);

  line();
  line("═══ proposals ═══════════════════════════════════════════════════");

  line();
  line(`relations to fill: ${report.relationFills.length}`);
  for (const r of report.relationFills) {
    line(`  relation source_id=${r.sourceId}`);
    for (const reason of r.reasons) line(`    · ${reason}`);
  }

  line();
  const kindCounts = new Map<string, number>();
  for (const e of report.eventInserts) {
    const k = String(e.kind);
    kindCounts.set(k, (kindCounts.get(k) ?? 0) + 1);
  }
  line(`life events to insert: ${report.eventInserts.length}`);
  for (const [kind, n] of [...kindCounts].sort((a, b) => b[1] - a[1])) {
    line(`  ${String(n).padStart(5)}  ${kind}`);
  }

  line();
  const updateCounts = new Map<string, number>();
  for (const u of report.eventUpdates) {
    for (const reason of u.reasons) {
      const key = reason.split(" ←")[0].split(" ")[0];
      updateCounts.set(key, (updateCounts.get(key) ?? 0) + 1);
    }
  }
  line(`life events to correct: ${report.eventUpdates.length}`);
  for (const [field, n] of [...updateCounts].sort((a, b) => b[1] - a[1])) {
    line(`  ${String(n).padStart(5)}  ${field}`);
  }
  // Corrections are the only category that changes an existing value —
  // print every one of them in full.
  for (const u of report.eventUpdates) {
    if (!("kind" in u.patch) && !("info" in u.patch)) continue;
    line(`  event source_id=${u.sourceId}`);
    for (const reason of u.reasons) line(`    · ${reason}`);
  }

  line();
  line("═══ reported, NOT applied without --fix-misended ════════════════");
  line();
  line(
    `relations wrongly marked as ended by the old import rule: ${report.relationMisended.length}`
  );
  for (const r of report.relationMisended) {
    line(`  relation source_id=${r.sourceId}: ${r.reasons[0]}`);
  }
  if (report.relationMisended.length > 0 && !args.fixMisended) {
    line();
    line("  → re-run with --apply --fix-misended to clear these.");
  }

  line();
  line("═══ warnings (never auto-fixed) ═════════════════════════════════");
  line();
  line(
    `persons whose stored death date is actually a burial date ` +
      `(PERSOON.OVERLIJDEN='B'): ${report.burialDatedPersons.length}`
  );
  line(
    "  The .hzb records only one date for these people and flags it as the"
  );
  line(
    "  burial. Moving it automatically would invent a death date, so it is"
  );
  line("  left exactly as imported.");
  if (report.burialDatedPersons.length > 0) {
    line(
      `  source ids: ${report.burialDatedPersons.slice(0, 20).join(", ")}` +
        (report.burialDatedPersons.length > 20
          ? `, … (${report.burialDatedPersons.length - 20} more)`
          : "")
    );
  }
  if (report.unexpectedKindChanges.length > 0) {
    line();
    line(
      `event kinds that differ from the source but are NOT retyped ` +
        `(possibly edited in the app): ${report.unexpectedKindChanges.length}`
    );
    for (const c of report.unexpectedKindChanges.slice(0, 20)) {
      line(`  source_id=${c.sourceId}: ${c.from} in DB, ${c.to} in source`);
    }
  }
  if (report.missingRelations > 0 || report.missingPersons > 0) {
    line();
    line(
      `source rows with no match in this tree: ` +
        `${report.missingPersons} persons, ${report.missingRelations} relations`
    );
    line("  (expected to be 0 for the tree this file was imported into)");
  }
  if (report.placesCreated.length > 0) {
    line();
    line(`places that would be created: ${report.placesCreated.length}`);
    for (const name of report.placesCreated.slice(0, 20)) line(`  ${name}`);
  }
  line();
}

// ─── Apply ────────────────────────────────────────────────────────────

async function applyReport(
  db: SupabaseClient,
  treeId: string,
  report: Report,
  args: Args
): Promise<void> {
  const cap = <T>(rows: T[]): T[] =>
    Number.isFinite(args.limit) ? rows.slice(0, args.limit) : rows;

  const relationFills = cap(report.relationFills);
  console.log(`\napplying ${relationFills.length} relation fills...`);
  for (const r of relationFills) {
    const patch = { ...r.patch };
    if (r.endPlaceName) {
      const placeId = await report.places.create(db, treeId, r.endPlaceName);
      // Falling back to free text keeps the name rather than losing it
      // when the places insert is rejected.
      if (placeId) patch.end_place_id = placeId;
      else patch.end_place_text = r.endPlaceName;
    }
    if (Object.keys(patch).length === 0) continue;
    const { error } = await db
      .from("relations")
      .update(patch)
      .eq("id", r.id)
      .eq("tree_id", treeId);
    if (error) console.error(`  ! relation ${r.sourceId}: ${error.message}`);
  }

  const inserts = cap(report.eventInserts);
  console.log(`inserting ${inserts.length} life events...`);
  for (let i = 0; i < inserts.length; i += BATCH) {
    const chunk = inserts.slice(i, i + BATCH);
    // (tree_id, source_id) is unique — upserting on it makes a partial
    // previous run safe to resume.
    const { error } = await db
      .from("life_events")
      .upsert(chunk, { onConflict: "tree_id,source_id" });
    if (error) console.error(`  ! life_events chunk ${i}: ${error.message}`);
  }

  const eventUpdates = cap(report.eventUpdates);
  console.log(`correcting ${eventUpdates.length} life events...`);
  for (const u of eventUpdates) {
    const { error } = await db
      .from("life_events")
      .update(u.patch)
      .eq("id", u.id)
      .eq("tree_id", treeId);
    if (error) console.error(`  ! event ${u.sourceId}: ${error.message}`);
  }

  if (args.fixMisended) {
    const misended = cap(report.relationMisended);
    console.log(`clearing is_ended on ${misended.length} relations...`);
    for (const r of misended) {
      const { error } = await db
        .from("relations")
        .update(r.patch)
        .eq("id", r.id)
        .eq("tree_id", treeId);
      if (error) console.error(`  ! relation ${r.sourceId}: ${error.message}`);
    }
  } else if (report.relationMisended.length > 0) {
    console.log(
      `skipping ${report.relationMisended.length} mis-ended relations (no --fix-misended)`
    );
  }
}

// ─── Main ─────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  console.log(`hzb file: ${args.file}`);
  console.log(`tree id:  ${args.treeId}`);
  console.log(`mode:     ${args.apply ? "APPLY" : "dry run"}${args.fixMisended ? " +fix-misended" : ""}`);
  if (Number.isFinite(args.limit)) console.log(`limit:    ${args.limit} per category`);

  console.log("\nparsing .hzb ...");
  const result = parseHzbFile(args.file);
  console.log(
    `  persons=${result.persons.length} relations=${result.relations.length} ` +
      `events=${result.events.length} relationEnds=${result.relationEnds.length}`
  );

  const db = serviceClient();
  const report = await plan(db, args.treeId, result);
  printReport(report, args);

  const total =
    report.relationFills.length +
    report.eventInserts.length +
    report.eventUpdates.length +
    (args.fixMisended ? report.relationMisended.length : 0);

  if (!args.apply) {
    console.log(`dry run — ${total} changes proposed, nothing written.`);
    console.log("re-run with --apply to write them.");
    return;
  }
  if (total === 0) {
    console.log("nothing to do — the tree already matches the source.");
    return;
  }
  await applyReport(db, args.treeId, report, args);
  console.log("\ndone. Re-run without --apply to confirm zero remaining proposals.");
}

main().catch((err) => {
  console.error("ENRICH FAILED:", err?.message || err);
  if (err?.details) console.error("details:", err.details);
  process.exit(1);
});
