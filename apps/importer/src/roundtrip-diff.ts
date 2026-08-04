#!/usr/bin/env node
import { loadEnv } from "./env.js";
import { serviceClient } from "./supabase.js";
import type { SupabaseClient } from "@supabase/supabase-js";

// Compare two trees, person by person, relation by relation, event by
// event. This is the L6 acceptance check: export the real tree, import
// the .ged back as a scratch tree, and diff the two.
//
//   npx tsx src/roundtrip-diff.ts --a <originalTreeId> --b <scratchTreeId>
//
// A test can tell us the serializer round-trips its own output. Only this
// can tell us the DATABASE round-trips — that what came back is the same
// family, with the same dates, in the same relationships, after passing
// through six tables, three triggers and a text format from 1996.
//
// Matching is by `source_id` where both trees have one, and by a content
// key otherwise: a re-import assigns fresh source_ids in file order, and
// the file's order is the original's `source_id asc` order, so the two
// line up — but only if nothing was dropped. Falling back to a content
// key means a mismatch shows up as a real difference rather than as
// every row being off by one.
//
// Service role, read-only. It touches no writes at all.

loadEnv();

interface Args {
  a: string;
  b: string;
  limit: number;
  verbose: boolean;
}

function parseArgs(argv: string[]): Args {
  const args: Record<string, string> = {};
  const flags = new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--verbose") flags.add("verbose");
    else if (arg.startsWith("--")) args[arg.slice(2)] = argv[++i];
  }
  if (!args.a || !args.b) {
    console.error(
      "usage: tsx src/roundtrip-diff.ts --a <treeId> --b <treeId> [--limit 40] [--verbose]"
    );
    process.exit(2);
  }
  return {
    a: args.a,
    b: args.b,
    limit: Number(args.limit ?? 40),
    verbose: flags.has("verbose"),
  };
}

const PAGE = 1000;

async function pageAll<T>(
  db: SupabaseClient,
  table: string,
  columns: string,
  treeId: string
): Promise<T[]> {
  const out: T[] = [];
  let from = 0;
  for (;;) {
    const { data, error } = await db
      .from(table)
      .select(columns)
      .eq("tree_id", treeId)
      .order("source_id", { ascending: true, nullsFirst: false })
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

interface Row {
  id: string;
  source_id: number | null;
  [key: string]: unknown;
}

/** Everything about a person that an export is supposed to preserve. */
function personKey(p: Row): string {
  return [
    p.name,
    p.first_name,
    p.middle_name,
    p.surname,
    p.nickname,
    p.gender,
    // The decoded date, not the raw: the raw legitimately changes shape
    // (a Haza packed integer becomes `12 JAN 1890`), but the date it
    // means must not.
    p.birth_date ?? "",
    p.death_date ?? "",
    p.alive === null ? "?" : String(p.alive),
  ].join("|");
}

function relationKey(r: Row, nameOf: (id: string) => string): string {
  const a = nameOf(r.person1_id as string);
  const b = nameOf(r.person2_id as string);
  // Symmetric kinds are stored canonically by uuid, and uuids differ
  // between the two trees, so compare the pair unordered.
  const pair = r.kind === "parent_child" ? `${a}>${b}` : [a, b].sort().join("~");
  return [
    r.kind,
    pair,
    String(r.marriage_flag),
    r.marriage_date ?? "",
    r.relationship_type ?? "",
    String(r.is_ended),
    r.end_date ?? "",
  ].join("|");
}

function eventKeyFor(
  e: Row,
  personName: (id: string | null) => string,
  relationLabel: (id: string | null) => string
): string {
  return [
    e.kind,
    e.person_id ? `P:${personName(e.person_id as string)}` : `R:${relationLabel(e.relation_id as string)}`,
    e.event_date ?? "",
    e.place_text ?? "",
    e.profession ?? "",
    e.residence ?? "",
    e.specification ?? "",
  ].join("|");
}

/** Multiset difference: what is in `a` and not in `b`, and vice versa. */
function diffKeys(a: string[], b: string[]): { onlyA: string[]; onlyB: string[] } {
  const countB = new Map<string, number>();
  for (const k of b) countB.set(k, (countB.get(k) ?? 0) + 1);
  const onlyA: string[] = [];
  for (const k of a) {
    const n = countB.get(k) ?? 0;
    if (n > 0) countB.set(k, n - 1);
    else onlyA.push(k);
  }
  const onlyB: string[] = [];
  for (const [k, n] of countB) for (let i = 0; i < n; i++) onlyB.push(k);
  return { onlyA, onlyB };
}

interface Section {
  label: string;
  countA: number;
  countB: number;
  onlyA: string[];
  onlyB: string[];
}

function report(section: Section, limit: number): boolean {
  const clean = section.onlyA.length === 0 && section.onlyB.length === 0;
  const mark = clean ? "OK  " : "DIFF";
  console.log(
    `${mark} ${section.label.padEnd(14)} ${section.countA} → ${section.countB}` +
      (clean ? "" : `  (${section.onlyA.length} missing, ${section.onlyB.length} added)`)
  );
  if (!clean) {
    for (const k of section.onlyA.slice(0, limit)) console.log(`       - ${k}`);
    if (section.onlyA.length > limit) {
      console.log(`       … ${section.onlyA.length - limit} more missing`);
    }
    for (const k of section.onlyB.slice(0, limit)) console.log(`       + ${k}`);
    if (section.onlyB.length > limit) {
      console.log(`       … ${section.onlyB.length - limit} more added`);
    }
  }
  return clean;
}

async function loadTree(db: SupabaseClient, treeId: string) {
  const persons = await pageAll<Row>(
    db,
    "persons",
    "id, source_id, name, first_name, middle_name, surname, nickname, gender, birth_date, death_date, alive",
    treeId
  );
  const relations = await pageAll<Row>(
    db,
    "relations",
    "id, source_id, person1_id, person2_id, kind, marriage_flag, marriage_date, relationship_type, is_ended, end_date",
    treeId
  );
  const events = await pageAll<Row>(
    db,
    "life_events",
    "id, source_id, person_id, relation_id, kind, event_date, place_text, profession, residence, specification",
    treeId
  );
  const places = await pageAll<Row>(db, "places", "id, source_id, name", treeId);

  const nameById = new Map(persons.map((p) => [p.id, personKey(p)]));
  const nameOf = (id: string) => nameById.get(id) ?? `<missing:${id}>`;
  const relationById = new Map(relations.map((r) => [r.id, relationKey(r, nameOf)]));

  return {
    persons,
    relations,
    events,
    places,
    nameOf,
    relationLabel: (id: string | null) => (id ? (relationById.get(id) ?? `<missing:${id}>`) : ""),
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const db = serviceClient();

  console.log(`comparing\n  A ${args.a}  (original)\n  B ${args.b}  (round-tripped)\n`);

  const [a, b] = await Promise.all([loadTree(db, args.a), loadTree(db, args.b)]);

  const sections: Section[] = [
    {
      label: "persons",
      countA: a.persons.length,
      countB: b.persons.length,
      ...diffKeys(a.persons.map(personKey), b.persons.map(personKey)),
    },
    {
      label: "relations",
      countA: a.relations.length,
      countB: b.relations.length,
      ...diffKeys(
        a.relations.map((r) => relationKey(r, a.nameOf)),
        b.relations.map((r) => relationKey(r, b.nameOf))
      ),
    },
    {
      label: "life events",
      countA: a.events.length,
      countB: b.events.length,
      ...diffKeys(
        a.events.map((e) => eventKeyFor(e, (id) => (id ? a.nameOf(id) : ""), a.relationLabel)),
        b.events.map((e) => eventKeyFor(e, (id) => (id ? b.nameOf(id) : ""), b.relationLabel))
      ),
    },
    {
      label: "places",
      countA: a.places.length,
      countB: b.places.length,
      ...diffKeys(
        a.places.map((p) => String(p.name)),
        b.places.map((p) => String(p.name))
      ),
    },
  ];

  let allClean = true;
  for (const section of sections) {
    if (!report(section, args.verbose ? 10_000 : args.limit)) allClean = false;
  }

  console.log("");
  console.log("EXPECTED to differ — these are deliberately not exported:");
  console.log("  · medical conditions and documents (GEDCOM has no structure for them)");
  console.log("  · photos and avatars (binaries are not embedded)");
  console.log("  · hidden flags (every person is exported; hidden is an app-side concept)");
  console.log("");

  if (allClean) {
    console.log("No differences. The round trip preserved every compared fact.");
    process.exit(0);
  }
  console.log("Differences found — see above. This is a FAILED round trip.");
  process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
