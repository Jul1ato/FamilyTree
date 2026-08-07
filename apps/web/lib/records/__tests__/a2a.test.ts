import { describe, expect, it } from "vitest";
import {
  a2aDate,
  a2aRecordType,
  a2aRole,
  a2aToExtractedRecord,
} from "../providers/a2a";

// The A2A mapper is the reason Feature B can be trusted with a date: the
// model never re-types what an archive published, so a wrong date can only
// come from the archive or from this file. These tests are the file's half
// of that bargain.
//
// The exact JSON envelope Open Archives wraps A2A in is not verified
// against a live response yet (the key is unset). What is fixed here is
// the mapping itself — the vocabulary, the date shapes, and the direction
// of a parent-child edge — which is what would be expensive to get wrong
// quietly.

describe("a2aDate", () => {
  it("renders each precision the records actually have", () => {
    expect(a2aDate({ Year: "1897", Month: "3", Day: "12" })).toBe("12-03-1897");
    expect(a2aDate({ Year: "1897", Month: "03" })).toBe("03-1897");
    expect(a2aDate({ Year: "1897" })).toBe("1897");
    expect(a2aDate({})).toBe("");
  });

  it("reads the namespaced form the same way", () => {
    expect(
      a2aDate({ "a2a:Year": "1897", "a2a:Month": "03", "a2a:Day": "01" })
    ).toBe("01-03-1897");
  });
});

describe("a2aRecordType", () => {
  it("maps the archives' own wording, however they spell it", () => {
    expect(a2aRecordType("BS Geboorte")).toBe("birth");
    expect(a2aRecordType("Geboorteakte")).toBe("birth");
    expect(a2aRecordType("DTB Dopen")).toBe("baptism");
    expect(a2aRecordType("BS Huwelijk")).toBe("marriage");
    expect(a2aRecordType("Ondertrouw")).toBe("marriage_banns");
    expect(a2aRecordType("BS Overlijden")).toBe("death");
    expect(a2aRecordType("Begraafboek")).toBe("burial");
    expect(a2aRecordType("Iets heel anders")).toBe("other");
  });

  it("does not read a marriage as banns or the other way round", () => {
    expect(a2aRecordType("Huwelijk")).toBe("marriage");
    expect(a2aRecordType("Huwelijksafkondiging")).toBe("marriage_banns");
  });
});

describe("a2aRole", () => {
  it("reads bruidegom before bruid — the substring that inverts a marriage", () => {
    expect(a2aRole("Bruidegom")).toEqual({ role: "groom", parentOf: null });
    expect(a2aRole("Bruid")).toEqual({ role: "bride", parentOf: null });
  });

  it("keeps track of whose parent somebody is", () => {
    expect(a2aRole("Vader van de bruid")).toEqual({
      role: "father",
      parentOf: "bride",
    });
    expect(a2aRole("Moeder van de bruidegom")).toEqual({
      role: "mother",
      parentOf: "groom",
    });
    expect(a2aRole("Vader")).toEqual({ role: "father", parentOf: null });
  });

  it("maps the supporting cast", () => {
    expect(a2aRole("Getuige").role).toBe("witness");
    expect(a2aRole("Aangever").role).toBe("informant");
    expect(a2aRole("Overledene").role).toBe("deceased");
    expect(a2aRole("Kind").role).toBe("child");
  });
});

describe("a2aToExtractedRecord", () => {
  const birthDoc = {
    "a2a:Source": {
      "a2a:SourceType": "BS Geboorte",
      "a2a:SourceReference": {
        "a2a:Institution": "Gelders Archief",
        "a2a:Collection": "BS Geboorte Aalten",
        "a2a:DocumentNumber": "42",
      },
      "a2a:SourcePlace": { "a2a:Place": "Aalten" },
    },
    "a2a:Event": {
      "a2a:EventType": "Geboorte",
      "a2a:EventDate": { "a2a:Year": "1897", "a2a:Month": "03", "a2a:Day": "12" },
      "a2a:EventPlace": { "a2a:Place": "Aalten" },
    },
    "a2a:Person": [
      {
        "@pid": "Person:1",
        "a2a:PersonName": {
          "a2a:PersonNameFirstName": "Willem",
          "a2a:PersonNamePrefixLastName": "de",
          "a2a:PersonNameLastName": "Groot",
        },
        "a2a:Gender": "Man",
      },
      {
        "@pid": "Person:2",
        "a2a:PersonName": {
          "a2a:PersonNameFirstName": "Hendrik",
          "a2a:PersonNamePrefixLastName": "de",
          "a2a:PersonNameLastName": "Groot",
        },
        "a2a:Gender": "Man",
        "a2a:Profession": "wagenmaker",
      },
    ],
    "a2a:RelationEP": [
      { "a2a:PersonKeyRef": "Person:1", "a2a:RelationType": "Kind" },
      { "a2a:PersonKeyRef": "Person:2", "a2a:RelationType": "Vader" },
    ],
  };

  it("maps a birth entry into the same shape a scan produces", () => {
    const mapped = a2aToExtractedRecord(birthDoc);
    expect(mapped).not.toBeNull();
    const { record } = mapped!;

    expect(record.recordType).toBe("birth");
    expect(record.recordDateRaw).toBe("12-03-1897");
    expect(record.placeText).toBe("Aalten");
    expect(record.archiveOrSource).toContain("Gelders Archief");
    expect(record.registrationNumber).toBe("42");

    expect(record.persons.map((p) => p.name)).toEqual([
      "Willem de Groot",
      "Hendrik de Groot",
    ]);
    expect(record.persons[0].role).toBe("child");
    expect(record.persons[1].role).toBe("father");
    expect(record.persons[1].occupation).toBe("wagenmaker");
    // An index entry is a transcription too, just not one we watched.
    expect(record.persons[0].confidence).toBe("medium");
  });

  it("links the child to the parent, child first", () => {
    const { record } = a2aToExtractedRecord(birthDoc)!;
    expect(record.relationships).toHaveLength(1);
    expect(record.relationships[0]).toMatchObject({
      kind: "parent_child",
      person1Ref: "p1", // the child
      person2Ref: "p2", // the parent
    });
  });

  it("attaches a bride's father to the bride, not to the groom", () => {
    const marriage = {
      "a2a:Source": { "a2a:SourceType": "BS Huwelijk" },
      "a2a:Event": { "a2a:EventType": "Huwelijk" },
      "a2a:Person": [
        { "@pid": "P1", "a2a:PersonName": { "a2a:PersonNameFirstName": "Jan" } },
        { "@pid": "P2", "a2a:PersonName": { "a2a:PersonNameFirstName": "Anna" } },
        { "@pid": "P3", "a2a:PersonName": { "a2a:PersonNameFirstName": "Derk" } },
      ],
      "a2a:RelationEP": [
        { "a2a:PersonKeyRef": "P1", "a2a:RelationType": "Bruidegom" },
        { "a2a:PersonKeyRef": "P2", "a2a:RelationType": "Bruid" },
        { "a2a:PersonKeyRef": "P3", "a2a:RelationType": "Vader van de bruid" },
      ],
    };
    const { record } = a2aToExtractedRecord(marriage)!;

    const parentEdge = record.relationships.find((r) => r.kind === "parent_child");
    expect(parentEdge).toMatchObject({ person1Ref: "p2", person2Ref: "p3" });

    const partnerEdge = record.relationships.find((r) => r.kind === "partner");
    expect(partnerEdge).toBeDefined();
  });

  it("gives a lone person on a death entry the role the record implies", () => {
    const death = {
      "a2a:Source": { "a2a:SourceType": "BS Overlijden" },
      "a2a:Event": { "a2a:EventType": "Overlijden" },
      "a2a:Person": [
        { "@pid": "P1", "a2a:PersonName": { "a2a:PersonNameLiteral": "Willem de Groot" } },
      ],
    };
    const { record } = a2aToExtractedRecord(death)!;
    expect(record.recordType).toBe("death");
    expect(record.persons[0].role).toBe("deceased");
  });

  it("returns nothing for a document that names nobody", () => {
    expect(a2aToExtractedRecord({ "a2a:Source": { "a2a:SourceType": "BS Geboorte" } })).toBeNull();
    expect(a2aToExtractedRecord(null)).toBeNull();
    expect(a2aToExtractedRecord("not a document")).toBeNull();
  });

  it("reads the un-namespaced form identically", () => {
    const plain = {
      Source: { SourceType: "Geboorte" },
      Event: { EventType: "Geboorte", EventDate: { Year: "1900" } },
      Person: [{ "@pid": "x", PersonName: { PersonNameFirstName: "Jan" } }],
      RelationEP: [{ PersonKeyRef: "x", RelationType: "Kind" }],
    };
    const { record } = a2aToExtractedRecord(plain)!;
    expect(record.recordType).toBe("birth");
    expect(record.recordDateRaw).toBe("1900");
    expect(record.persons[0].role).toBe("child");
  });
});
