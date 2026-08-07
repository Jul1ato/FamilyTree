import { describe, expect, it } from "vitest";
import type { TreePerson } from "@/lib/tree/types";
import { normalizeExtractedRecord, type ExtractedRecord } from "../extraction";
import { extractionToPlan, sourceFrom, toStorableRelationDate } from "../to-plan";

// The mapper is where a transcription becomes a set of proposed writes.
// Two things it does are worth pinning down forever:
//
//   * life events are DERIVED from the record type and each person's
//     role, not reported by a model; and
//   * parent_child edges keep the app's canonical order (person1 is the
//     child), because getting that backwards inverts a family and looks
//     entirely plausible on screen.

function record(over: Partial<ExtractedRecord> = {}): ExtractedRecord {
  return normalizeExtractedRecord({
    recordType: "baptism",
    recordDateRaw: "12-03-1897",
    placeText: "Aalten",
    archiveOrSource: "Gelders Archief, DTB Aalten",
    registrationNumber: "42",
    transcript: "…",
    confidenceNote: "",
    persons: [
      {
        ref: "p1",
        role: "child",
        name: "Willem de Groot",
        firstName: "Willem",
        surname: "de Groot",
        gender: "M",
        birthDateRaw: "10-03-1897",
        birthPlace: "Aalten",
        deathDateRaw: "",
        deathPlace: "",
        ageAtRecord: "",
        occupation: "",
        residence: "",
        confidence: "high",
        notes: "",
      },
      {
        ref: "p2",
        role: "father",
        name: "Hendrik de Groot",
        firstName: "Hendrik",
        surname: "de Groot",
        gender: "M",
        birthDateRaw: "",
        birthPlace: "",
        deathDateRaw: "",
        deathPlace: "",
        ageAtRecord: "34",
        occupation: "wagenmaker",
        residence: "",
        confidence: "high",
        notes: "",
      },
      {
        ref: "p3",
        role: "witness",
        name: "Anna Wilterdink",
        firstName: "Anna",
        surname: "Wilterdink",
        gender: "V",
        birthDateRaw: "",
        birthPlace: "",
        deathDateRaw: "",
        deathPlace: "",
        ageAtRecord: "",
        occupation: "",
        residence: "",
        confidence: "medium",
        notes: "",
      },
    ],
    relationships: [
      { kind: "parent_child", person1Ref: "p1", person2Ref: "p2", note: "" },
    ],
    ...over,
  });
}

function person(over: Partial<TreePerson> = {}): TreePerson {
  return {
    id: "11111111-1111-1111-1111-111111111111",
    name: "Willem de Groot",
    gender: "M",
    nickname: "",
    firstName: "Willem",
    middleName: "",
    surname: "de Groot",
    birth: "1897",
    birthRaw: null,
    birthPlace: "Aalten",
    death: null,
    deathRaw: null,
    deathPlace: null,
    alive: false,
    notes: null,
    isPlaceholder: false,
    avatarPath: null,
    updatedAt: "2026-01-01T00:00:00Z",
    ...over,
  };
}

const scan = { kind: "scan", scanId: "aaaaaaaa-1111-1111-1111-111111111111" } as const;

describe("extractionToPlan", () => {
  it("derives a baptism for the child and a witness event for the witness", () => {
    const plan = extractionToPlan({ record: record(), provenance: scan, persons: [] });
    const kinds = plan.events.map((e) => `${e.personRef}:${e.eventKind}`);
    expect(kinds).toContain("p1:baptism");
    expect(kinds).toContain("p3:witness_baptism");
    // The father was not baptised here, whatever else he was.
    expect(kinds).not.toContain("p2:baptism");
  });

  it("turns a stated trade into a profession event", () => {
    const plan = extractionToPlan({ record: record(), provenance: scan, persons: [] });
    const trade = plan.events.find(
      (e) => e.personRef === "p2" && e.eventKind === "profession"
    );
    expect(trade?.profession).toBe("wagenmaker");
    expect(trade?.eventDateRaw).toBe("12-03-1897");
  });

  it("keeps person1 as the child in a parent_child edge", () => {
    const plan = extractionToPlan({ record: record(), provenance: scan, persons: [] });
    expect(plan.relations[0]).toMatchObject({
      kind: "parent_child",
      person1Ref: "p1",
      person2Ref: "p2",
    });
  });

  it("suggests the existing person and marks the item unambiguous", () => {
    const plan = extractionToPlan({
      record: record(),
      provenance: scan,
      persons: [person()],
    });
    const child = plan.persons.find((p) => p.ref === "p1")!;
    expect(child.suggestion).toEqual({
      kind: "match",
      personId: "11111111-1111-1111-1111-111111111111",
    });
    expect(child.unambiguous).toBe(true);
  });

  it("reports a conflict rather than proposing an overwrite", () => {
    const plan = extractionToPlan({
      record: record(),
      provenance: scan,
      // Same person, different recorded birthplace.
      persons: [person({ birthPlace: "Winterswijk" })],
    });
    const child = plan.persons.find((p) => p.ref === "p1")!;
    const candidate = child.candidates[0];
    expect(candidate.conflicts.map((c) => c.field)).toContain("birthPlace");
    // A conflict is a question, so this one is not auto-appliable.
    expect(child.unambiguous).toBe(false);
  });

  it("keeps a low-confidence reading out of the unambiguous subset", () => {
    const base = record();
    const shaky = normalizeExtractedRecord({
      ...base,
      persons: base.persons.map((p) =>
        p.ref === "p3" ? { ...p, confidence: "low" } : p
      ),
    });
    const plan = extractionToPlan({ record: shaky, provenance: scan, persons: [] });
    const witness = plan.persons.find((p) => p.ref === "p3")!;
    expect(witness.suggestion).toEqual({ kind: "create" });
    expect(witness.unambiguous).toBe(false);
  });

  it("never lets two people on one document resolve to the same person", () => {
    const twins = normalizeExtractedRecord({
      ...record(),
      persons: [
        {
          ref: "p1",
          role: "child",
          name: "Willem de Groot",
          firstName: "Willem",
          surname: "de Groot",
          gender: "M",
          birthDateRaw: "1897",
          birthPlace: "Aalten",
          deathDateRaw: "",
          deathPlace: "",
          ageAtRecord: "",
          occupation: "",
          residence: "",
          confidence: "high",
          notes: "",
        },
        {
          ref: "p2",
          role: "father",
          name: "Willem de Groot",
          firstName: "Willem",
          surname: "de Groot",
          gender: "M",
          birthDateRaw: "1897",
          birthPlace: "Aalten",
          deathDateRaw: "",
          deathPlace: "",
          ageAtRecord: "",
          occupation: "",
          residence: "",
          confidence: "high",
          notes: "",
        },
      ],
      relationships: [],
    });
    const plan = extractionToPlan({
      record: twins,
      provenance: scan,
      persons: [person()],
    });
    const matched = plan.persons.filter((p) => p.suggestion.kind === "match");
    expect(matched).toHaveLength(1);
  });

  it("pins the searched person without consulting the matcher", () => {
    const plan = extractionToPlan({
      record: record(),
      provenance: { kind: "provider", provider: "openarch", url: "https://x", externalId: "e1" },
      persons: [person({ id: "99999999-9999-9999-9999-999999999999" })],
      pinned: { ref: "p2", personId: "99999999-9999-9999-9999-999999999999" },
    });
    const father = plan.persons.find((p) => p.ref === "p2")!;
    expect(father.suggestion).toEqual({
      kind: "match",
      personId: "99999999-9999-9999-9999-999999999999",
    });
    // And nobody else on the record may claim them.
    const others = plan.persons.filter((p) => p.ref !== "p2");
    for (const item of others) {
      expect(item.candidates.map((c) => c.personId)).not.toContain(
        "99999999-9999-9999-9999-999999999999"
      );
    }
  });

  it("carries a marriage date onto the partner edge, but only a storable one", () => {
    const marriage = normalizeExtractedRecord({
      ...record(),
      recordType: "marriage",
      recordDateRaw: "12-03-1897",
      persons: [
        { ...record().persons[0], ref: "p1", role: "groom" },
        { ...record().persons[1], ref: "p2", role: "bride", gender: "V" },
      ],
      relationships: [{ kind: "partner", person1Ref: "p1", person2Ref: "p2", note: "" }],
    });
    const plan = extractionToPlan({ record: marriage, provenance: scan, persons: [] });
    expect(plan.relations[0].marriageDateRaw).toBe("12-03-1897");

    const vague = normalizeExtractedRecord({ ...marriage, recordDateRaw: "ca. 1897" });
    const vaguePlan = extractionToPlan({ record: vague, provenance: scan, persons: [] });
    // "ca." is an explicit uncertainty and the column cannot hold it, so
    // it stays out rather than being rounded into a stated fact.
    expect(vaguePlan.relations[0].marriageDateRaw).toBe("");
  });

  it("drops an edge to somebody who is not on the record", () => {
    const dangling = normalizeExtractedRecord({
      ...record(),
      relationships: [
        { kind: "parent_child", person1Ref: "p1", person2Ref: "p9", note: "" },
      ],
    });
    const plan = extractionToPlan({ record: dangling, provenance: scan, persons: [] });
    expect(plan.relations).toHaveLength(0);
  });
});

describe("sourceFrom", () => {
  it("builds a citation out of the record's own words", () => {
    const source = sourceFrom(record(), scan);
    expect(source.title).toBe("Doopinschrijving, Aalten, 1897");
    expect(source.citation).toContain("Gelders Archief");
    expect(source.citation).toContain("nr. 42");
    expect(source.url).toBe("");
  });

  it("carries the provider's permalink through", () => {
    const source = sourceFrom(record(), {
      kind: "provider",
      provider: "openarch",
      url: "https://www.openarchieven.nl/elo:1234",
      externalId: "elo:1234",
    });
    expect(source.url).toBe("https://www.openarchieven.nl/elo:1234");
    expect(source.citation).toContain("openarch elo:1234");
  });
});

describe("toStorableRelationDate", () => {
  it("accepts exactly what the relation column will validate", () => {
    expect(toStorableRelationDate("1897")).toBe("1897");
    expect(toStorableRelationDate("1897-03")).toBe("1897-03");
    expect(toStorableRelationDate("12-03-1897")).toBe("12-03-1897");
    expect(toStorableRelationDate("ca. 1897")).toBe("");
    expect(toStorableRelationDate("maart 1897")).toBe("");
  });
});
