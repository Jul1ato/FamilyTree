// ExtractedRecord + the tree → a ReviewPlan.
//
// Pure: same inputs, same plan, no clients, no clock, no randomness. That
// is what makes it the piece worth unit-testing, and it is also why a
// review can be persisted on the scan row and re-rendered next week
// without re-running anything.
//
// The interesting decision in here is that **life events are derived, not
// reported**. The model says who was on the document and what they were
// to it; the table below says what that means in this app's vocabulary. A
// baptism record with two witnesses produces one `baptism` and two
// `witness_baptism` rows because of these twenty lines, not because a
// model picked three values out of a fifteen-value enum. One less thing
// to hallucinate, and one place to fix when the mapping turns out wrong.

import type { TreePerson } from "@/lib/tree/types";
import type { LifeEventKind, ProposedPersonFields } from "@/lib/ai/proposals";
import { FLEX_DATE_RE } from "@/lib/validation/schemas";
import type {
  ArchiveScan,
  ExtractedPerson,
  ExtractedRecord,
  PersonRole,
  RecordType,
} from "./extraction";
import { matchPerson, yearOf, SUGGEST_MIN, type MatchTarget } from "./match";
import type {
  FieldConflict,
  MatchCandidate,
  PersonSnapshot,
  Provenance,
  ReviewEventItem,
  ReviewPersonItem,
  ReviewPlan,
  ReviewRelationItem,
  ReviewSource,
} from "./plan";

export interface ToPlanInput {
  record: ExtractedRecord;
  provenance: Provenance;
  /** The slim payload, already filtered by RLS and the hidden flag. */
  persons: readonly TreePerson[];
  /**
   * Feature B only: the person the search was run for. Their ref is
   * resolved to this id without going through the matcher — we already
   * know who we were looking for, and re-deriving it could disagree.
   */
  pinned?: { ref: string; personId: string };
  /** The scanned original, when a provider published one. */
  archiveScan?: ArchiveScan | null;
}

/**
 * Which person ON THE RECORD is the person a search was run for.
 *
 * Run through the same scorer the matcher uses, one candidate deep: the
 * subject of a record found by searching for somebody is usually — but
 * not always — that somebody, and a marriage record found through the
 * groom's name lists his parents too. Below the suggestion threshold this
 * returns nothing and every person on the record goes through the
 * ordinary matcher, which is the safe outcome.
 */
export function pinnedRefFor(
  record: ExtractedRecord,
  target: TreePerson
): { ref: string; personId: string } | undefined {
  let bestRef: string | null = null;
  let bestScore = -1;
  for (const p of record.persons) {
    const { candidates } = matchPerson(
      {
        name: p.name,
        firstName: p.firstName,
        surname: p.surname,
        gender: p.gender,
        birthDateRaw: p.birthDateRaw,
        birthPlace: p.birthPlace,
        deathDateRaw: p.deathDateRaw,
        deathPlace: p.deathPlace,
      },
      [target]
    );
    const top = candidates[0];
    if (top && top.score > bestScore) {
      bestScore = top.score;
      bestRef = p.ref;
    }
  }
  return bestRef && bestScore >= SUGGEST_MIN
    ? { ref: bestRef, personId: target.id }
    : undefined;
}

// ── Which roles are the record ABOUT ─────────────────────────────────

const PRINCIPALS: readonly PersonRole[] = [
  "subject",
  "child",
  "bride",
  "groom",
  "partner",
  "deceased",
];

function isPrincipal(role: PersonRole): boolean {
  return PRINCIPALS.includes(role);
}

// ── Record type + role → life events ─────────────────────────────────
//
// Only what the record ITSELF establishes. A birth certificate proves a
// birth, but the birth date belongs on the person's own row (the app has
// columns for it) and would be a duplicate as an event; a baptism has no
// column anywhere, so it becomes an event. That asymmetry is the rule:
// an event row exists for what the person record cannot hold.

function eventKindsFor(
  recordType: RecordType,
  role: PersonRole
): LifeEventKind[] {
  const out: LifeEventKind[] = [];

  switch (recordType) {
    case "baptism":
      if (isPrincipal(role)) out.push("baptism");
      else if (role === "witness") out.push("witness_baptism");
      break;
    case "marriage":
      // The marriage itself lands on the partner relation, not here.
      if (role === "witness") out.push("marriage_witness");
      break;
    case "marriage_banns":
      if (isPrincipal(role)) out.push("marriage_banns");
      else if (role === "witness") out.push("marriage_witness");
      break;
    case "burial":
      if (isPrincipal(role)) out.push("burial");
      break;
    default:
      break;
  }

  return out;
}

// ── Dates ────────────────────────────────────────────────────────────

/**
 * A date relations.marriage_date_raw will actually accept, or "".
 *
 * Deliberately exact-match only. Squeezing "ca. 1890" into "1890" would
 * turn an explicit uncertainty into a stated fact, which is the one
 * transformation a genealogy app must never make quietly. The full text
 * survives in the citation either way.
 */
export function toStorableRelationDate(raw: string): string {
  const s = raw.trim();
  return FLEX_DATE_RE.test(s) ? s : "";
}

// ── Person fields ────────────────────────────────────────────────────

function fieldsFrom(p: ExtractedPerson): ProposedPersonFields {
  const fields: ProposedPersonFields = {};
  if (p.name) fields.name = p.name;
  if (p.firstName) fields.firstName = p.firstName;
  if (p.surname) fields.surname = p.surname;
  // X is "the record didn't say", and writing it over a recorded gender
  // would be a loss dressed up as an update.
  if (p.gender !== "X") fields.gender = p.gender;
  if (p.birthDateRaw) fields.birthDateRaw = p.birthDateRaw;
  if (p.birthPlace) fields.birthPlace = p.birthPlace;
  if (p.deathDateRaw) fields.deathDateRaw = p.deathDateRaw;
  if (p.deathPlace) fields.deathPlace = p.deathPlace;
  // A death date means deceased — the server and a DB trigger both force
  // this anyway, and saying it here keeps the review card honest about
  // what pressing Apply will do.
  if (p.deathDateRaw) fields.alive = false;
  return fields;
}

/** Dates agree when they name the same year; text is compared folded. */
function sameValue(field: keyof ProposedPersonFields, a: string, b: string): boolean {
  if (field === "birthDateRaw" || field === "deathDateRaw") {
    const ya = yearOf(a);
    const yb = yearOf(b);
    if (ya !== null && yb !== null) return ya === yb;
  }
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/**
 * Where the record and an existing person disagree.
 *
 * Only fields the slim payload actually carries. notes and the raw date
 * encodings are loaded lazily by the drawer and are null here — claiming
 * "the tree says nothing" about a field we simply haven't read would put
 * a false reassurance in front of the reviewer.
 */
function conflictsAgainst(
  fields: ProposedPersonFields,
  person: TreePerson
): FieldConflict[] {
  const current: Partial<Record<keyof ProposedPersonFields, string | null>> = {
    name: person.name,
    firstName: person.firstName,
    surname: person.surname,
    gender: person.gender,
    birthDateRaw: person.birth,
    birthPlace: person.birthPlace,
    deathDateRaw: person.death,
    deathPlace: person.deathPlace,
  };

  const out: FieldConflict[] = [];
  for (const [key, proposed] of Object.entries(fields)) {
    const field = key as keyof ProposedPersonFields;
    if (typeof proposed !== "string" || !proposed) continue;
    const existing = (current[field] ?? "").toString().trim();
    if (!existing) continue;
    if (sameValue(field, existing, proposed)) continue;
    out.push({ field, current: existing, proposed });
  }
  return out;
}

function snapshotOf(person: TreePerson): PersonSnapshot {
  return {
    name: person.name ?? "",
    firstName: person.firstName ?? "",
    middleName: person.middleName ?? "",
    surname: person.surname ?? "",
    nickname: person.nickname ?? "",
    gender: person.gender,
    birthPlace: person.birthPlace ?? "",
    deathPlace: person.deathPlace ?? "",
    alive: person.alive,
    isPlaceholder: person.isPlaceholder,
    updatedAt: person.updatedAt,
  };
}

// ── The source row this record becomes ───────────────────────────────

const RECORD_TYPE_NL: Record<RecordType, string> = {
  birth: "Geboorteakte",
  baptism: "Doopinschrijving",
  marriage: "Huwelijksakte",
  marriage_banns: "Huwelijksafkondiging",
  death: "Overlijdensakte",
  burial: "Begraafinschrijving",
  census: "Volkstelling",
  residence: "Woonregister",
  military: "Militieregister",
  notarial: "Notariële akte",
  other: "Akte",
};

/**
 * A default title and citation, from the record's own words.
 *
 * Dutch labels, not translated ones: this is stored data that outlives
 * whichever language the reviewer happened to be using, and every one of
 * these records is a Dutch archival document. The panel lets the reviewer
 * rewrite both before anything is saved.
 */
export function sourceFrom(
  record: ExtractedRecord,
  provenance: Provenance
): ReviewSource {
  const year = yearOf(record.recordDateRaw);
  const titleParts = [
    RECORD_TYPE_NL[record.recordType],
    record.placeText,
    year ? String(year) : "",
  ].filter(Boolean);

  const citationParts = [
    record.archiveOrSource,
    record.registrationNumber ? `nr. ${record.registrationNumber}` : "",
    record.placeText,
    record.recordDateRaw,
  ].filter(Boolean);

  if (provenance.kind === "provider") {
    citationParts.push(
      provenance.externalId
        ? `${provenance.provider} ${provenance.externalId}`
        : provenance.provider
    );
  }

  return {
    title: titleParts.join(", "),
    citation: citationParts.join(" — "),
    url: provenance.kind === "provider" ? provenance.url : "",
  };
}

// ── The mapper ───────────────────────────────────────────────────────

export function extractionToPlan(input: ToPlanInput): ReviewPlan {
  const { record, provenance, persons, pinned, archiveScan } = input;

  // Ids already spoken for. Seeded with the pinned person so nobody else
  // on the same document can be matched to them — two names on one page
  // are two people, and collapsing them is the failure that produces a
  // father married to himself.
  const taken = new Set<string>();
  if (pinned) taken.add(pinned.personId);

  // Built once: a 13k-person tree makes this the difference between one
  // pass and one pass per name on the certificate.
  const byId = new Map(persons.map((x) => [x.id, x]));

  const items: ReviewPersonItem[] = [];

  for (const p of record.persons) {
    const fieldUpdates = fieldsFrom(p);

    if (pinned && p.ref === pinned.ref) {
      const person = byId.get(pinned.personId);
      const candidate: MatchCandidate | null = person
        ? {
            personId: person.id,
            name: person.name || "N.N.",
            birth: person.birth,
            death: person.death,
            birthPlace: person.birthPlace,
            score: 100,
            reasons: [],
            conflicts: conflictsAgainst(fieldUpdates, person),
            snapshot: snapshotOf(person),
          }
        : null;
      items.push({
        ref: p.ref,
        role: p.role,
        displayName: p.name || "N.N.",
        gender: p.gender,
        confidence: p.confidence,
        notes: p.notes,
        fieldUpdates,
        candidates: candidate ? [candidate] : [],
        suggestion: candidate
          ? { kind: "match", personId: candidate.personId }
          : { kind: "skip" },
        unambiguous:
          !!candidate && candidate.conflicts.length === 0 && p.confidence !== "low",
      });
      continue;
    }

    const target: MatchTarget = {
      name: p.name,
      firstName: p.firstName,
      surname: p.surname,
      gender: p.gender,
      birthDateRaw: p.birthDateRaw,
      birthPlace: p.birthPlace,
      deathDateRaw: p.deathDateRaw,
      deathPlace: p.deathPlace,
    };
    const { candidates: raw, suggestion } = matchPerson(target, persons, taken);

    const candidates: MatchCandidate[] = [];
    for (const c of raw) {
      const person = byId.get(c.personId);
      // matchPerson only ever returns ids it read out of `persons`, so
      // this cannot miss — but a candidate with no snapshot would reach
      // the applier as an update with every field blank, and that is not
      // a risk worth leaving to an invariant.
      if (!person) continue;
      candidates.push({
        ...c,
        conflicts: conflictsAgainst(fieldUpdates, person),
        snapshot: snapshotOf(person),
      });
    }

    if (suggestion.kind === "match") taken.add(suggestion.personId);

    const suggested =
      suggestion.kind === "match"
        ? candidates.find((c) => c.personId === suggestion.personId) ?? null
        : null;

    // What `auto` mode is allowed to touch, and nothing else:
    //
    //   * a match the matcher is sure of, with no field it would have to
    //     overwrite; or
    //   * a create — a name the tree has never seen is not a duplication
    //     risk, and an extra person is visible, undoable and obvious in
    //     a way a silently merged one is not;
    //
    // and in both cases only when the transcription of THIS person was
    // not flagged low-confidence.
    const unambiguous =
      p.confidence !== "low" &&
      (suggestion.kind === "create" ||
        (!!suggested &&
          suggested.score >= SUGGEST_MIN &&
          suggested.conflicts.length === 0));

    items.push({
      ref: p.ref,
      role: p.role,
      displayName: p.name || "N.N.",
      gender: p.gender,
      confidence: p.confidence,
      notes: p.notes,
      fieldUpdates,
      candidates,
      suggestion,
      unambiguous: suggestion.kind === "skip" ? false : unambiguous,
    });
  }

  // ── Relations ──────────────────────────────────────────────────────

  const known = new Set(items.map((i) => i.ref));
  const marriageDate =
    record.recordType === "marriage"
      ? toStorableRelationDate(record.recordDateRaw)
      : "";
  const marriagePlace = record.recordType === "marriage" ? record.placeText : "";

  const relations: ReviewRelationItem[] = record.relationships
    .filter((r) => known.has(r.person1Ref) && known.has(r.person2Ref))
    .map((r) => ({
      kind: r.kind,
      person1Ref: r.person1Ref,
      person2Ref: r.person2Ref,
      note: r.note,
      marriageDateRaw: r.kind === "partner" ? marriageDate : "",
      marriagePlace: r.kind === "partner" ? marriagePlace : "",
    }));

  // ── Events ─────────────────────────────────────────────────────────

  const events: ReviewEventItem[] = [];
  for (const p of record.persons) {
    if (!known.has(p.ref)) continue;

    for (const eventKind of eventKindsFor(record.recordType, p.role)) {
      events.push({
        personRef: p.ref,
        eventKind,
        eventDateRaw: record.recordDateRaw,
        placeText: record.placeText,
        profession: "",
        residence: "",
        info: "",
      });
    }

    // Trade and address are stated on the record about the person, not
    // about the event it registers — so they travel with the person
    // whatever kind of document this is.
    if (p.occupation) {
      events.push({
        personRef: p.ref,
        eventKind: "profession",
        eventDateRaw: record.recordDateRaw,
        placeText: record.placeText,
        profession: p.occupation,
        residence: "",
        info: "",
      });
    }
    if (p.residence) {
      events.push({
        personRef: p.ref,
        eventKind: "residence",
        eventDateRaw: record.recordDateRaw,
        placeText: record.placeText,
        profession: "",
        residence: p.residence,
        info: "",
      });
    }
  }

  return {
    provenance,
    record,
    persons: items,
    relations,
    events,
    source: sourceFrom(record, provenance),
    archiveScan: archiveScan ?? null,
  };
}
