// Duplicate-persons review report.
//
// The 2026-04-21 HZB import merged overlapping family files, and a chunk
// of the tree came in twice: same name, same birth date, two different
// person rows. This script finds every such pair (or triple) that is
// STILL in the tree, ranks the two sides by how much data each one
// carries, and writes a Dutch, large-print Markdown report a family reviewer
// can tick boxes on. It is READ-ONLY — it never writes to the database.
//
// Run:
//   cd apps/web && npx tsx scripts/duplicate-pairs-report.ts
//
// Output:
//   a local Markdown report path (not committed)

import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const TREE_ID = process.env.TREE_ID;
if (!TREE_ID) {
  console.error("Set TREE_ID to the tree you are reviewing.");
  process.exit(1);
}

// The script is meant to be run from apps/web (see header comment), so
// resolve both the env file and the docs output relative to that cwd
// rather than __dirname — keeps it correct whether tsx runs the file as
// CJS or ESM.
const APPS_WEB_DIR = process.cwd();
const REPO_ROOT = path.resolve(APPS_WEB_DIR, "..", "..");
const ENV_FILE = path.resolve(APPS_WEB_DIR, ".env.local");
const OUT_FILE = path.resolve(
  process.env.DUPLICATE_REPORT_OUT || path.join(REPO_ROOT, "tmp", "duplicate-persons-report.md")
);

// ─── .env.local parsing (simple line parsing, no dependency) ───────────

function loadEnv(file: string): Record<string, string> {
  const out: Record<string, string> = {};
  const text = readFileSync(file, "utf8");
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

const env = loadEnv(ENV_FILE);
const SUPABASE_URL = env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = env.SUPABASE_SERVICE_ROLE_KEY;
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error(`Missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY in ${ENV_FILE}`);
  process.exit(1);
}

const supabase: SupabaseClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

// ─── Types ───────────────────────────────────────────────────────────

interface PersonRow {
  id: string;
  name: string;
  first_name: string;
  middle_name: string;
  surname: string;
  nickname: string;
  gender: string | null;
  birth_date: string | null;
  death_date: string | null;
  birth_place_id: string | null;
  death_place_id: string | null;
  alive: boolean | null;
  notes: string;
  source_id: number | null;
  created_at: string;
}

interface RelationRow {
  person1_id: string;
  person2_id: string;
  kind: "partner" | "parent_child" | "lives_with" | "other";
  relationship_type: string | null;
  marriage_date: string | null;
}

interface Side {
  person: PersonRow;
  birthPlace: string | null;
  deathPlace: string | null;
  parents: string[];
  children: string[];
  partners: { name: string; type: string | null; marriageDate: string | null }[];
  lifeEventCount: number;
  photoCount: number;
  filledFieldCount: number;
  relationCount: number;
}

interface Group {
  key: string;
  surname: string;
  sides: Side[]; // sorted richest-first
  flag: string | null;
}

// ─── Pagination / batching helpers ──────────────────────────────────

async function fetchAllRows<T>(
  build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>
): Promise<T[]> {
  const pageSize = 1000;
  let from = 0;
  const rows: T[] = [];
  for (;;) {
    const { data, error } = await build(from, from + pageSize - 1);
    if (error) throw error;
    if (!data || data.length === 0) break;
    rows.push(...data);
    if (data.length < pageSize) break;
    from += pageSize;
  }
  return rows;
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

// ─── Data loading ────────────────────────────────────────────────────

async function fetchCandidatePersons(): Promise<PersonRow[]> {
  return fetchAllRows<PersonRow>((from, to) =>
    supabase
      .from("persons")
      .select(
        "id, name, first_name, middle_name, surname, nickname, gender, birth_date, death_date, birth_place_id, death_place_id, alive, notes, source_id, created_at"
      )
      .eq("tree_id", TREE_ID)
      .eq("is_placeholder", false)
      .eq("hidden", false)
      .not("birth_date", "is", null)
      .range(from, to)
  );
}

async function fetchDeletionAuditIds(): Promise<Set<string>> {
  const rows = await fetchAllRows<{ original_person_id: string }>((from, to) =>
    supabase.from("deletion_audit").select("original_person_id").eq("tree_id", TREE_ID).range(from, to)
  );
  return new Set(rows.map((r) => r.original_person_id));
}

async function fetchPlacesByIds(ids: string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  for (const batch of chunk(ids, 100)) {
    if (batch.length === 0) continue;
    const { data, error } = await supabase.from("places").select("id, name").in("id", batch);
    if (error) throw error;
    for (const row of data ?? []) map.set(row.id, row.name);
  }
  return map;
}

async function fetchRelationsTouching(ids: string[]): Promise<RelationRow[]> {
  const out: RelationRow[] = [];
  for (const batch of chunk(ids, 40)) {
    if (batch.length === 0) continue;
    const idList = batch.join(",");
    const rows = await fetchAllRows<RelationRow>((from, to) =>
      supabase
        .from("relations")
        .select("person1_id, person2_id, kind, relationship_type, marriage_date")
        .eq("tree_id", TREE_ID)
        .or(`person1_id.in.(${idList}),person2_id.in.(${idList})`)
        .range(from, to)
    );
    out.push(...rows);
  }
  return out;
}

async function fetchPersonNames(ids: string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  for (const batch of chunk(ids, 100)) {
    if (batch.length === 0) continue;
    const { data, error } = await supabase.from("persons").select("id, name").in("id", batch);
    if (error) throw error;
    for (const row of data ?? []) map.set(row.id, row.name);
  }
  return map;
}

async function fetchCounts(table: "life_events" | "person_photos", ids: string[]): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  for (const batch of chunk(ids, 100)) {
    if (batch.length === 0) continue;
    const rows = await fetchAllRows<{ person_id: string }>((from, to) =>
      supabase.from(table).select("person_id").in("person_id", batch).range(from, to)
    );
    for (const row of rows) counts.set(row.person_id, (counts.get(row.person_id) ?? 0) + 1);
  }
  return counts;
}

// ─── Grouping & scoring ──────────────────────────────────────────────

function groupKey(name: string, birthDate: string): string {
  return `${name.trim().toLowerCase()}|${birthDate}`;
}

function filledFieldCount(p: PersonRow): number {
  let n = 0;
  if (p.death_date) n++;
  if (p.birth_place_id) n++;
  if (p.death_place_id) n++;
  if (p.gender) n++;
  if (p.notes && p.notes.trim() !== "") n++;
  if (p.nickname && p.nickname.trim() !== "") n++;
  if (p.middle_name && p.middle_name.trim() !== "") n++;
  if (p.alive !== null) n++;
  if (p.source_id !== null) n++;
  return n;
}

function compareSides(a: Side, b: Side): number {
  // Richer side first: more relations, then more life events, then more
  // filled person fields. Stable tiebreak: lower source_id (earlier
  // import), then id, so re-runs are deterministic.
  if (a.relationCount !== b.relationCount) return b.relationCount - a.relationCount;
  if (a.lifeEventCount !== b.lifeEventCount) return b.lifeEventCount - a.lifeEventCount;
  if (a.filledFieldCount !== b.filledFieldCount) return b.filledFieldCount - a.filledFieldCount;
  const aSrc = a.person.source_id ?? Number.MAX_SAFE_INTEGER;
  const bSrc = b.person.source_id ?? Number.MAX_SAFE_INTEGER;
  if (aSrc !== bSrc) return aSrc - bSrc;
  return a.person.id.localeCompare(b.person.id);
}

function namesOverlap(a: string[], b: string[]): boolean {
  const setA = new Set(a.map((n) => n.trim().toLowerCase()));
  return b.some((n) => setA.has(n.trim().toLowerCase()));
}

function computeFlag(sides: Side[]): string | null {
  for (let i = 0; i < sides.length; i++) {
    for (let j = i + 1; j < sides.length; j++) {
      const A = sides[i];
      const B = sides[j];
      const bothHaveParents = A.parents.length > 0 && B.parents.length > 0;
      const bothHavePartners = A.partners.length > 0 && B.partners.length > 0;
      const parentsDisjoint = bothHaveParents && !namesOverlap(A.parents, B.parents);
      const partnersDisjoint =
        bothHavePartners && !namesOverlap(A.partners.map((p) => p.name), B.partners.map((p) => p.name));
      if (parentsDisjoint && partnersDisjoint) {
        return "Let op: ouders EN partners komen niet overeen — dit lijken twee verschillende mensen met toevallig dezelfde naam en geboortedatum, geen dubbele invoer.";
      }
      if (parentsDisjoint && bothHaveParents) {
        return "Let op: de ouders komen niet overeen. Controleer dit extra goed voordat u samenvoegen aanvinkt.";
      }
    }
  }
  return null;
}

// ─── Formatting ──────────────────────────────────────────────────────

const MONTHS_NL = [
  "januari",
  "februari",
  "maart",
  "april",
  "mei",
  "juni",
  "juli",
  "augustus",
  "september",
  "oktober",
  "november",
  "december",
];

function formatDate(raw: string | null): string {
  if (!raw) return "—";
  const m = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(raw.trim());
  if (!m) return raw; // unusual encoding — show as-is rather than hide it
  const [, y, mo, d] = m;
  if (!mo) return y;
  const monthName = MONTHS_NL[Number(mo) - 1] ?? mo;
  if (!d) return `${monthName} ${y}`;
  return `${Number(d)} ${monthName} ${y}`;
}

const RELATIONSHIP_TYPE_NL: Record<string, string> = {
  married: "getrouwd",
  church_married: "kerkelijk gehuwd",
  betrothed: "ondertrouwd",
  partnership: "partnerschap",
  living_together: "samenwonend",
  lat: "LAT-relatie",
  extramarital: "buitenechtelijke relatie",
  other: "partner",
};

function partnerLabel(p: { name: string; type: string | null; marriageDate: string | null }): string {
  const typeLabel = p.type ? (RELATIONSHIP_TYPE_NL[p.type] ?? "partner") : "partner";
  const dateSuffix = p.marriageDate ? `, ${formatDate(p.marriageDate)}` : "";
  return `${p.name} (${typeLabel}${dateSuffix})`;
}

function joinNames(names: string[]): string {
  return names.length > 0 ? names.join(", ") : "—";
}

function escapeMd(text: string): string {
  return text.replace(/\|/g, "\\|");
}

// ─── Main ───────────────────────────────────────────────────────────

async function main() {
  console.log(`Reading persons for tree ${TREE_ID} (is_placeholder=false, hidden=false, birth_date not null)…`);
  const [persons, deletedIds] = await Promise.all([fetchCandidatePersons(), fetchDeletionAuditIds()]);

  const eligible = persons.filter((p) => !deletedIds.has(p.id));

  const byKey = new Map<string, PersonRow[]>();
  for (const p of eligible) {
    const key = groupKey(p.name, p.birth_date as string);
    const arr = byKey.get(key);
    if (arr) arr.push(p);
    else byKey.set(key, [p]);
  }

  const dupGroups = [...byKey.entries()].filter(([, rows]) => rows.length > 1);
  console.log(`Found ${dupGroups.length} candidate group(s) with count > 1.`);

  const candidateIds = dupGroups.flatMap(([, rows]) => rows.map((r) => r.id));

  const [relations, placeMap, lifeEventCounts, photoCounts] = await Promise.all([
    fetchRelationsTouching(candidateIds),
    fetchPlacesByIds([
      ...new Set(
        dupGroups
          .flatMap(([, rows]) => rows)
          .flatMap((r) => [r.birth_place_id, r.death_place_id])
          .filter((id): id is string => !!id)
      ),
    ]),
    fetchCounts("life_events", candidateIds),
    fetchCounts("person_photos", candidateIds),
  ]);

  // Names for the "other side" of every relation touching a candidate
  // (parents/children/partners are frequently NOT themselves duplicates).
  const otherPartyIds = new Set<string>();
  const candidateSet = new Set(candidateIds);
  for (const r of relations) {
    if (candidateSet.has(r.person1_id) && !candidateSet.has(r.person2_id)) otherPartyIds.add(r.person2_id);
    if (candidateSet.has(r.person2_id) && !candidateSet.has(r.person1_id)) otherPartyIds.add(r.person1_id);
  }
  const nameMap = await fetchPersonNames([...otherPartyIds]);
  for (const id of candidateIds) {
    const p = dupGroups.flatMap(([, rows]) => rows).find((r) => r.id === id);
    if (p) nameMap.set(id, p.name);
  }

  function buildSide(p: PersonRow): Side {
    const parents: string[] = [];
    const children: string[] = [];
    const partners: Side["partners"] = [];
    for (const r of relations) {
      if (r.kind === "parent_child" && r.person1_id === p.id) {
        parents.push(nameMap.get(r.person2_id) ?? "(onbekend)");
      } else if (r.kind === "parent_child" && r.person2_id === p.id) {
        children.push(nameMap.get(r.person1_id) ?? "(onbekend)");
      } else if (r.kind === "partner" && (r.person1_id === p.id || r.person2_id === p.id)) {
        const otherId = r.person1_id === p.id ? r.person2_id : r.person1_id;
        partners.push({
          name: nameMap.get(otherId) ?? "(onbekend)",
          type: r.relationship_type,
          marriageDate: r.marriage_date,
        });
      }
    }
    const relationCount = parents.length + children.length + partners.length;
    return {
      person: p,
      birthPlace: p.birth_place_id ? (placeMap.get(p.birth_place_id) ?? null) : null,
      deathPlace: p.death_place_id ? (placeMap.get(p.death_place_id) ?? null) : null,
      parents,
      children,
      partners,
      lifeEventCount: lifeEventCounts.get(p.id) ?? 0,
      photoCount: photoCounts.get(p.id) ?? 0,
      filledFieldCount: filledFieldCount(p),
      relationCount,
    };
  }

  const groups: Group[] = dupGroups.map(([key, rows]) => {
    const sides = rows.map(buildSide).sort(compareSides);
    const surname = (sides[0].person.surname || "").trim() || sides[0].person.name.trim().split(/\s+/).pop() || "?";
    return { key, surname, sides, flag: computeFlag(sides) };
  });

  // Sort by surname (locale-aware), then by birth date, then by name, for
  // a stable, readable order.
  groups.sort((a, b) => {
    const s = a.surname.localeCompare(b.surname, "nl", { sensitivity: "base" });
    if (s !== 0) return s;
    const bd = (a.sides[0].person.birth_date ?? "").localeCompare(b.sides[0].person.birth_date ?? "");
    if (bd !== 0) return bd;
    return a.sides[0].person.name.localeCompare(b.sides[0].person.name, "nl");
  });

  // ─── Render Markdown ─────────────────────────────────────────────

  const today = new Date().toISOString().slice(0, 10);
  const lines: string[] = [];

  lines.push("# Dubbele personen in de stamboom — augustus 2026");
  lines.push("");
  lines.push(`*Overzicht gemaakt op ${today}, voor a family reviewer.*`);
  lines.push("");
  lines.push("---");
  lines.push("");
  lines.push("## Waarom staat iemand hier twee keer?");
  lines.push("");
  lines.push(
    "Toen op 21 april 2026 de oude Haza-bestanden zijn ingeladen, bleken een paar families in **twee** bestanden te staan — allebei een stukje van dezelfde familie, met overlap. Het programma kon toen niet altijd zien dat het om dezelfde persoon ging, en heeft die mensen dus **twee keer** aangemaakt: twee rijtjes met dezelfde naam en dezelfde geboortedatum."
  );
  lines.push("");
  lines.push(
    `Hieronder staan ${groups.length} van die gevallen. Steeds ziet u **kant A** en **kant B** naast elkaar: dezelfde naam, dezelfde geboortedatum, maar mogelijk net iets andere gegevens erbij (ouders, partner, kinderen, overlijden). Bij elk geval staat een voorstel: welke kant we zouden aanhouden, en welke kant daar dan in zou opgaan. Er wordt **niets** samengevoegd voordat u dat heeft aangevinkt — dit is alleen een overzicht om te controleren.`
  );
  lines.push("");
  lines.push("**Wat vragen we van u?** Zet bij elk nummer één kruisje:");
  lines.push("");
  lines.push("- **Ja, samenvoegen** — dit is inderdaad dezelfde persoon, dubbel ingevoerd.");
  lines.push("- **Nee, twee verschillende mensen** — toevallig dezelfde naam en geboortedatum, maar niet dezelfde persoon.");
  lines.push("- **Weet ik niet** — dan laten we het voorlopig staan zoals het is.");
  lines.push("");
  lines.push(
    "Het is prima om dit in meerdere keren te doen — de gevallen zijn verdeeld in **stapels van ongeveer 10**, zodat u een stapel per keer kunt doen."
  );
  lines.push("");
  lines.push(
    "*Kleine, grijze regels onder elk voorstel (\"technisch: A = …\") zijn er voor Julian, niet voor u — die kunt u gewoon overslaan.*"
  );
  lines.push("");
  lines.push("---");
  lines.push("");

  let prevSurname: string | null = null;
  let flaggedCount = 0;

  groups.forEach((g, i) => {
    const num = i + 1;
    if (i % 10 === 0) {
      lines.push(`## Stapel ${Math.floor(i / 10) + 1}`);
      lines.push("");
    }
    if (g.surname !== prevSurname || i % 10 === 0) {
      lines.push(`### ${escapeMd(g.surname)}`);
      lines.push("");
      prevSurname = g.surname;
    }

    const letters = "ABCDEFGH";
    const displayName = g.sides[0].person.name;
    lines.push(`#### (${num}) ${escapeMd(displayName)}`);
    lines.push("");

    if (g.flag) {
      flaggedCount++;
      lines.push(`> **${g.flag}**`);
      lines.push("");
    }

    // Table: field | Kant A | Kant B | ...
    const header = ["", ...g.sides.map((_, idx) => `Kant ${letters[idx]}`)];
    const proposalRow = ["Voorstel", ...g.sides.map((_, idx) => (idx === 0 ? "aanhouden" : "samenvoegen"))];

    function fieldRow(label: string, values: string[]): string[] {
      // Bold a value where it differs from the first side's value —
      // that's the difference that matters to Opa.
      const base = values[0];
      const cells = values.map((v) => (v !== base ? `**${v}**` : v));
      return [label, ...cells];
    }

    const rows: string[][] = [
      proposalRow,
      fieldRow(
        "Geboren",
        g.sides.map((s) => {
          const d = formatDate(s.person.birth_date);
          return s.birthPlace ? `${d}, ${s.birthPlace}` : d;
        })
      ),
      fieldRow(
        "Overleden",
        g.sides.map((s) => {
          const d = formatDate(s.person.death_date);
          if (d === "—") return "—";
          return s.deathPlace ? `${d}, ${s.deathPlace}` : d;
        })
      ),
      fieldRow(
        "Ouders",
        g.sides.map((s) => joinNames(s.parents))
      ),
      fieldRow(
        "Partner(s)",
        g.sides.map((s) => (s.partners.length > 0 ? s.partners.map(partnerLabel).join("; ") : "—"))
      ),
      fieldRow(
        "Kinderen",
        g.sides.map((s) => joinNames(s.children))
      ),
      fieldRow(
        "Notities",
        g.sides.map((s) => (s.person.notes && s.person.notes.trim() !== "" ? "ja" : "nee"))
      ),
      fieldRow(
        "Gebeurtenissen / foto's",
        g.sides.map((s) => `${s.lifeEventCount} / ${s.photoCount}`)
      ),
    ];

    lines.push(`| ${header.join(" | ")} |`);
    lines.push(`| ${header.map(() => "---").join(" | ")} |`);
    for (const r of rows) lines.push(`| ${r.join(" | ")} |`);
    lines.push("");

    const techIds = g.sides.map((s, idx) => `${letters[idx]} = \`${s.person.id}\``).join(", ");
    lines.push(`<div class="tech">technisch: ${techIds}</div>`);
    lines.push("");

    lines.push("`[ ] Ja, samenvoegen`&nbsp;&nbsp;&nbsp;`[ ] Nee, twee verschillende mensen`&nbsp;&nbsp;&nbsp;`[ ] Weet ik niet`");
    lines.push("");
    lines.push("---");
    lines.push("");
  });

  lines.push("## Hoe verder?");
  lines.push("");
  lines.push(
    "Julian verwerkt alleen de gevallen die u met **\"Ja, samenvoegen\"** heeft aangevinkt. Bij die gevallen wordt kant B (en eventueel C) samengevoegd in kant A: de gegevens van beide kanten blijven bewaard, er gaat niets verloren, en het kan altijd worden teruggedraaid via de Prullenbak. Gevallen met \"Nee\" of \"Weet ik niet\" blijven gewoon zoals ze nu zijn — die kunnen we altijd later nog eens bekijken."
  );
  lines.push("");

  const outText = lines.join("\n");
  mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  writeFileSync(OUT_FILE, outText, "utf8");

  // ─── Stdout summary ────────────────────────────────────────────

  const perSurname = new Map<string, number>();
  for (const g of groups) perSurname.set(g.surname, (perSurname.get(g.surname) ?? 0) + 1);
  const sortedSurnames = [...perSurname.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

  console.log("");
  console.log(`Totaal aantal groepen (paren/drietallen): ${groups.length}`);
  console.log(`Groepen met meer dan 2 personen: ${groups.filter((g) => g.sides.length > 2).length}`);
  console.log(`Gevallen met een "Let op" (mogelijk geen duplicaat): ${flaggedCount}`);
  console.log("");
  console.log("Per achternaam:");
  for (const [surname, count] of sortedSurnames) {
    console.log(`  ${surname}: ${count}`);
  }
  console.log("");
  console.log(`Geschreven naar: ${OUT_FILE}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
