import type {
  EventKind,
  GedcomDate,
  GedcomDomain,
  GedcomEdge,
  GedcomEvent,
  GedcomPerson,
  GedcomSource,
  PartnerRelationshipType,
  RelationKind,
} from "@familytree/gedcom";
import { edgeKey } from "@familytree/gedcom";
import type { TreeExportData } from "./gedcom-read";

// Database rows → the serializer's domain.
//
// Pure: no database, no clock, no environment. That is what makes the
// export testable at all, and what lets "the same tree exports
// byte-identical" be a property rather than a hope.
//
// Person identity is the row's uuid, wrapped as an xref. The serializer
// renumbers everything to @I1@… in order, so these are internal handles,
// not something a reader ever sees.

export interface ExportManifest {
  /** Things GEDCOM cannot carry, named so the UI can say so out loud. */
  excluded: string[];
  /** Hidden persons ARE included; this is how many, so it can be stated. */
  hiddenIncluded: number;
  /** Relation endings emitted through the non-divorce fallback. */
  relationEndsAsEven: number;
  /** Dates that could not be expressed as GEDCOM syntax and became phrases. */
  datePhrases: number;
}

export interface BuiltExport {
  domain: GedcomDomain;
  manifest: ExportManifest;
}

const xrefOf = (id: string) => `@${id}@`;

function dateOf(raw: string | null, decoded: string | null): GedcomDate | null {
  if (!raw && !decoded) return null;
  // `raw` is authoritative and `decoded` is the fallback — the same order
  // the serializer's emitter uses.
  return { raw: raw ?? "", decoded: decoded ?? null, qualifier: null };
}

export function buildExportDomain(data: TreeExportData): BuiltExport {
  const placeName = new Map(data.places.map((p) => [p.id, p.name]));
  const nameOfPlace = (id: string | null, fallback = "") =>
    (id ? (placeName.get(id) ?? null) : null) ?? (fallback || null);

  const sourceRefsByPerson = new Map<string, Array<{ xref: string; note: string }>>();
  for (const ps of data.personSources) {
    const list = sourceRefsByPerson.get(ps.person_id) ?? [];
    list.push({ xref: xrefOf(ps.source_id), note: ps.note ?? "" });
    sourceRefsByPerson.set(ps.person_id, list);
  }

  const persons: GedcomPerson[] = data.persons.map((p, i) => ({
    xref: xrefOf(p.id),
    name: p.name ?? "",
    firstName: p.first_name ?? "",
    middleName: p.middle_name ?? "",
    surname: p.surname ?? "",
    nickname: p.nickname ?? "",
    gender: (p.gender ?? "X") as GedcomPerson["gender"],
    birth: dateOf(p.birth_date_raw, p.birth_date),
    birthPlace: nameOfPlace(p.birth_place_id),
    death: dateOf(p.death_date_raw, p.death_date),
    deathPlace: nameOfPlace(p.death_place_id),
    alive: p.alive,
    notes: p.notes ?? "",
    sourceRefs: sourceRefsByPerson.get(p.id) ?? [],
    // The reader already ordered by `source_id asc nulls last, id`; the
    // index preserves that without letting a null source_id collapse two
    // people onto the same order.
    order: i + 1,
  }));

  const edges: GedcomEdge[] = data.relations.map((r, i) => ({
    kind: r.kind as RelationKind,
    p1: xrefOf(r.person1_id),
    p2: xrefOf(r.person2_id),
    // The relation's own uuid, which is also how its archived FAM
    // fragment is keyed — that is what reunites the two in the serializer.
    famXref: xrefOf(r.id),
    relationshipType: (r.relationship_type ?? null) as PartnerRelationshipType | null,
    relationshipTypeRaw: r.relationship_type_raw ?? null,
    marriageFlag: r.marriage_flag,
    marriage: dateOf(r.marriage_date_raw, r.marriage_date),
    marriagePlace: nameOfPlace(r.marriage_place_id),
    isEnded: r.is_ended,
    end: dateOf(r.end_date_raw, r.end_date),
    endPlace: nameOfPlace(r.end_place_id, r.end_place_text),
    notes: r.notes ?? "",
    order: i + 1,
  }));

  const edgeKeyByRelationId = new Map(
    data.relations.map((r) => [r.id, edgeKey(r.kind as RelationKind, xrefOf(r.person1_id), xrefOf(r.person2_id))])
  );

  const events: GedcomEvent[] = data.events.map((e, i) => ({
    kind: e.kind as EventKind,
    personXref: e.person_id ? xrefOf(e.person_id) : null,
    edge: e.relation_id ? (edgeKeyByRelationId.get(e.relation_id) ?? null) : null,
    date: dateOf(e.event_date_raw, e.event_date),
    dateEnd: dateOf(e.event_date_end_raw, e.event_date_end),
    place: nameOfPlace(e.place_id, e.place_text),
    specification: e.specification ?? "",
    info: e.info ?? "",
    profession: e.profession ?? "",
    residence: e.residence ?? "",
    ageAtEvent: e.age_at_event,
    order: i + 1,
  }));

  const sources: GedcomSource[] = data.sources.map((s, i) => ({
    xref: xrefOf(s.id),
    title: s.title ?? "",
    citation: s.citation ?? "",
    order: i + 1,
  }));

  // Archived fragments, re-attached to the record they came from. The
  // serializer keys them by `${recordType}|${xref}`, and our xrefs are the
  // row uuids, so the entity id is the link.
  const fragments = data.fragments
    .filter((f) => f.entity_id && f.raw)
    .map((f) => ({
      recordType: (f.record_type === "FAM" ? "FAM" : "INDI") as "FAM" | "INDI",
      xref: xrefOf(f.entity_id!),
      raw: f.raw,
    }));

  const manifest = buildManifest(data, edges, events);

  return {
    domain: {
      header: {
        charsetDeclared: "UTF-8",
        charsetDetected: "utf-8",
        version: "5.5.1",
        producer: "FAMILYTREE_APP",
      },
      persons,
      edges,
      events,
      sources,
      fragments,
      warnings: [],
      unknownTags: {},
    },
    manifest,
  };
}

/**
 * What the export cannot carry, counted so the download page can say it
 * rather than let the user find out from a missing record years later.
 */
function buildManifest(
  data: TreeExportData,
  edges: GedcomEdge[],
  events: GedcomEvent[]
): ExportManifest {
  const hiddenIncluded = data.persons.filter((p) => p.hidden).length;

  // Mirrors the serializer's ending rule: the relation-columns fallback
  // only fires when no ending event did, and a non-marriage ending cannot
  // honestly be called a divorce.
  const endingEventEdges = new Set(
    events
      .filter(
        (e) =>
          e.edge &&
          (e.kind === "divorce" || (e.kind === "other" && e.specification.toUpperCase() === "ANUL"))
      )
      .map((e) => e.edge as string)
  );
  let relationEndsAsEven = 0;
  for (const edge of edges) {
    if (!edge.isEnded) continue;
    if (endingEventEdges.has(edgeKey(edge.kind, edge.p1, edge.p2))) continue;
    const marriageLike =
      edge.relationshipType === "married" ||
      edge.relationshipType === "church_married" ||
      edge.marriageFlag;
    if (!marriageLike) relationEndsAsEven++;
  }

  // A date whose raw text is not legal GEDCOM syntax is emitted as a
  // parenthesised phrase — legal and lossless, but worth disclosing,
  // because another program will show it as text rather than sort by it.
  let datePhrases = 0;
  const countPhrase = (raw: string | null, decoded: string | null) => {
    if (!raw) return;
    const trimmed = raw.trim();
    if (!trimmed) return;
    // Cheap proxy for the serializer's own test: anything the decoder
    // could not turn into an ISO date and that is not plainly numeric.
    if (!decoded && !/^\d+$/.test(trimmed)) datePhrases++;
  };
  for (const p of data.persons) {
    countPhrase(p.birth_date_raw, p.birth_date);
    countPhrase(p.death_date_raw, p.death_date);
  }
  for (const r of data.relations) {
    countPhrase(r.marriage_date_raw, r.marriage_date);
    countPhrase(r.end_date_raw, r.end_date);
  }
  for (const e of data.events) countPhrase(e.event_date_raw, e.event_date);

  return {
    excluded: [
      // GEDCOM has no medical structure at all, and inventing one would
      // put diagnoses in plaintext into a file people mail around — the
      // exact thing the encryption and the AAL2 gate exist to prevent.
      "medical",
      // Binaries are not embedded: OBJE can reference a file path, but a
      // path into our storage is useless to the recipient and a signed URL
      // is a bearer token with a shelf life.
      "photos",
    ],
    hiddenIncluded,
    relationEndsAsEven,
    datePhrases,
  };
}
