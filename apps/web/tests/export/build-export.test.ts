import { describe, it, expect } from "vitest";
import { serializeGedcom, parseGedcomBuffer } from "@familytree/gedcom";
import { buildExportDomain } from "@/lib/export/build-export";
import { exportFileName } from "@/lib/export/access";
import type { TreeExportData } from "@/lib/export/gedcom-read";

// Database rows → GEDCOM, tested end to end through the real serializer.
//
// Testing the mapper alone would prove only that it built the object it
// meant to. What matters is the file, so every assertion here is about
// text a genealogy program will read.

const P = (over: Partial<TreeExportData["persons"][number]> & { id: string }) => ({
  source_id: null,
  name: "",
  first_name: "",
  middle_name: "",
  surname: "",
  nickname: "",
  gender: "X" as const,
  birth_date: null,
  birth_date_raw: null,
  birth_place_id: null,
  death_date: null,
  death_date_raw: null,
  death_place_id: null,
  alive: null,
  notes: "",
  hidden: false,
  ...over,
});

const R = (over: Partial<TreeExportData["relations"][number]> & { id: string; person1_id: string; person2_id: string }) => ({
  source_id: null,
  kind: "partner" as const,
  marriage_flag: false,
  marriage_date: null,
  marriage_date_raw: null,
  marriage_place_id: null,
  relationship_type: null,
  relationship_type_raw: null,
  is_ended: false,
  end_date: null,
  end_date_raw: null,
  end_place_id: null,
  end_place_text: "",
  notes: "",
  ...over,
});

const E = (over: Partial<TreeExportData["events"][number]> & { id: string }) => ({
  source_id: null,
  person_id: null,
  relation_id: null,
  kind: "other",
  event_date: null,
  event_date_raw: null,
  event_date_end: null,
  event_date_end_raw: null,
  place_id: null,
  place_text: "",
  profession: "",
  residence: "",
  specification: "",
  info: "",
  age_at_event: null,
  ...over,
});

function data(over: Partial<TreeExportData> = {}): TreeExportData {
  return {
    tree: { id: "t1", name: "Test tree" },
    persons: [],
    relations: [],
    events: [],
    sources: [],
    personSources: [],
    places: [],
    fragments: [],
    ...over,
  };
}

const textOf = (d: TreeExportData) => serializeGedcom(buildExportDomain(d).domain).text;

const COUPLE = [
  P({ id: "p1", source_id: 1, name: "Jan Rozen", first_name: "Jan", surname: "Rozen", gender: "M" }),
  P({ id: "p2", source_id: 2, name: "Anna Smit", first_name: "Anna", surname: "Smit", gender: "V" }),
];

describe("people", () => {
  it("writes names, gender and dates a reader can use", () => {
    const text = textOf(
      data({
        persons: [
          P({
            id: "p1",
            source_id: 1,
            name: "Jan Willem van Rozen",
            first_name: "Jan",
            middle_name: "Willem",
            surname: "van Rozen",
            nickname: "Jantje",
            gender: "M",
            birth_date_raw: "12 JAN 1890",
            birth_date: "1890-01-12",
            birth_place_id: "pl1",
          }),
        ],
        places: [{ id: "pl1", name: "Amsterdam" }],
      })
    );
    expect(text).toContain("1 NAME Jan Willem /van Rozen/");
    expect(text).toContain("2 GIVN Jan Willem");
    expect(text).toContain("2 SURN van Rozen");
    expect(text).toContain("2 NICK Jantje");
    expect(text).toContain("1 SEX M");
    expect(text).toContain("2 DATE 12 JAN 1890");
    expect(text).toContain("2 PLAC Amsterdam");
  });

  it("converts an ISO date typed in the app into GEDCOM syntax", () => {
    const text = textOf(
      data({
        persons: [P({ id: "p1", source_id: 1, birth_date_raw: "2009-06-26", birth_date: "2009-06-26" })],
      })
    );
    expect(text).toContain("2 DATE 26 JUN 2009");
  });

  it("recovers the approximate flag from a Haza packed date", () => {
    // The one qualifier the SQL decoder throws away, so this is the only
    // place the app ever surfaces "this date was a guess".
    const packed = String(((1450 << 14) | 16) >>> 0);
    const text = textOf(
      data({ persons: [P({ id: "p1", source_id: 1, birth_date_raw: packed, birth_date: "1450" })] })
    );
    expect(text).toContain("2 DATE ABT 1450");
  });

  it("keeps an undecodable date as a phrase rather than guessing", () => {
    const text = textOf(
      data({
        persons: [P({ id: "p1", source_id: 1, birth_date_raw: "rond de grote brand", birth_date: null })],
      })
    );
    expect(text).toContain("2 DATE (rond de grote brand)");
  });

  it("marks a deceased person with no death date as `DEAT Y`", () => {
    const text = textOf(data({ persons: [P({ id: "p1", source_id: 1, alive: false })] }));
    expect(text).toContain("1 DEAT Y");
  });

  it("says nothing about death for a person the database is silent about", () => {
    const text = textOf(data({ persons: [P({ id: "p1", source_id: 1, alive: null })] }));
    expect(text).not.toContain("DEAT");
  });

  it("includes hidden people — the exporter can see them in the app", () => {
    const text = textOf(
      data({ persons: [P({ id: "p1", source_id: 1, name: "Secret Person", surname: "Person", hidden: true })] })
    );
    expect(text).toContain("/Person/");
  });
});

describe("families", () => {
  it("builds a FAM with slots by gender and links both spouses", () => {
    const text = textOf(
      data({
        persons: COUPLE,
        relations: [
          R({
            id: "r1",
            source_id: 1,
            person1_id: "p1",
            person2_id: "p2",
            marriage_flag: true,
            relationship_type: "married",
            marriage_date_raw: "3 MAY 1915",
            marriage_date: "1915-05-03",
          }),
        ],
      })
    );
    expect(text).toContain("1 HUSB @I1@");
    expect(text).toContain("1 WIFE @I2@");
    expect(text).toContain("1 MARR");
    expect(text).toContain("2 DATE 3 MAY 1915");
    expect(text).toContain("1 FAMS @F1@");
  });

  it("attaches children to their parents' family", () => {
    const text = textOf(
      data({
        persons: [...COUPLE, P({ id: "p3", source_id: 3, name: "Kees Rozen", surname: "Rozen" })],
        relations: [
          R({ id: "r1", source_id: 1, person1_id: "p1", person2_id: "p2" }),
          R({ id: "r2", source_id: 2, person1_id: "p3", person2_id: "p1", kind: "parent_child" }),
          R({ id: "r3", source_id: 3, person1_id: "p3", person2_id: "p2", kind: "parent_child" }),
        ],
      })
    );
    expect(text).toContain("1 CHIL @I3@");
    expect(text.match(/^0 @F\d+@ FAM$/gm)).toHaveLength(1);
    expect(text).toContain("1 FAMC @F1@");
  });
});

describe("the ending rule", () => {
  const ended = (over: Partial<TreeExportData>) =>
    textOf(
      data({
        persons: COUPLE,
        relations: [
          R({
            id: "r1",
            source_id: 1,
            person1_id: "p1",
            person2_id: "p2",
            marriage_flag: true,
            relationship_type: "married",
            is_ended: true,
            end_date_raw: "1930",
            end_date: "1930",
          }),
        ],
        ...over,
      })
    );

  it("emits one DIV from the relation columns when there is no ending event", () => {
    // This is the shape the in-app "mark as divorced" action produces: it
    // writes only the relation columns.
    const text = ended({});
    expect(text.match(/^1 DIV$/gm)).toHaveLength(1);
    expect(text).toContain("2 DATE 1930");
  });

  it("emits one DIV — not two — when BOTH the columns and an event exist", () => {
    // This is what an HZB or GEDCOM import produces, and emitting from
    // both sources is the obvious way to double every divorce in the file.
    const text = ended({
      events: [
        E({ id: "e1", source_id: 1, relation_id: "r1", kind: "divorce", event_date_raw: "1930", event_date: "1930" }),
      ],
    });
    expect(text.match(/^1 DIV$/gm)).toHaveLength(1);
  });

  it("emits one DIV per ending event when a couple divorced twice", () => {
    const text = ended({
      events: [
        E({ id: "e1", source_id: 1, relation_id: "r1", kind: "divorce", event_date_raw: "1920" }),
        E({ id: "e2", source_id: 2, relation_id: "r1", kind: "divorce", event_date_raw: "1940" }),
      ],
    });
    expect(text.match(/^1 DIV$/gm)).toHaveLength(2);
  });

  it("does not call the end of a partnership a divorce", () => {
    const text = textOf(
      data({
        persons: COUPLE,
        relations: [
          R({
            id: "r1",
            source_id: 1,
            person1_id: "p1",
            person2_id: "p2",
            relationship_type: "partnership",
            is_ended: true,
            end_date_raw: "1990",
          }),
        ],
      })
    );
    expect(text).not.toContain("1 DIV");
    expect(text).toContain("2 TYPE relation_end");
  });
});

describe("determinism", () => {
  const tree = data({
    persons: [...COUPLE, P({ id: "p3", source_id: 3, name: "Kees", surname: "Rozen" })],
    relations: [
      R({ id: "r1", source_id: 1, person1_id: "p1", person2_id: "p2", marriage_flag: true }),
      R({ id: "r2", source_id: 2, person1_id: "p3", person2_id: "p1", kind: "parent_child" }),
    ],
  });

  it("produces byte-identical output for the same rows", () => {
    expect(textOf(tree)).toBe(textOf(tree));
  });

  it("numbers people by source_id, so ids never leak into the file", () => {
    const text = textOf(tree);
    expect(text).toContain("0 @I1@ INDI");
    expect(text).not.toContain("p1");
  });
});

describe("the round trip", () => {
  it("an exported tree re-imports with the same people and edges", () => {
    const tree = data({
      persons: [
        ...COUPLE,
        P({ id: "p3", source_id: 3, name: "Kees Rozen", first_name: "Kees", surname: "Rozen" }),
      ],
      relations: [
        R({
          id: "r1",
          source_id: 1,
          person1_id: "p1",
          person2_id: "p2",
          marriage_flag: true,
          relationship_type: "married",
          marriage_date_raw: "3 MAY 1915",
          is_ended: true,
          end_date_raw: "1930",
        }),
        R({ id: "r2", source_id: 2, person1_id: "p3", person2_id: "p1", kind: "parent_child" }),
        R({ id: "r3", source_id: 3, person1_id: "p3", person2_id: "p2", kind: "parent_child" }),
      ],
    });

    const reimported = parseGedcomBuffer(Buffer.from(textOf(tree)));
    expect(reimported.persons).toHaveLength(3);
    expect(reimported.edges.filter((e) => e.kind === "partner")).toHaveLength(1);
    expect(reimported.edges.filter((e) => e.kind === "parent_child")).toHaveLength(2);

    const partner = reimported.edges.find((e) => e.kind === "partner")!;
    expect(partner.marriage?.raw).toBe("3 MAY 1915");
    expect(partner.isEnded).toBe(true);
    expect(reimported.events.filter((e) => e.kind === "divorce")).toHaveLength(1);
  });

  it("carries an archived vendor tag back out onto its record", () => {
    const text = textOf(
      data({
        persons: [P({ id: "p1", source_id: 1, name: "Jan", surname: "Rozen" })],
        fragments: [
          { record_type: "INDI", entity_table: "persons", entity_id: "p1", raw: "1 _UID abc-123" },
        ],
      })
    );
    expect(text).toContain("1 _UID abc-123");
  });
});

describe("the manifest", () => {
  it("counts hidden people so the page can say they are included", () => {
    const { manifest } = buildExportDomain(
      data({
        persons: [
          P({ id: "p1", source_id: 1, hidden: true }),
          P({ id: "p2", source_id: 2, hidden: false }),
        ],
      })
    );
    expect(manifest.hiddenIncluded).toBe(1);
  });

  it("names what GEDCOM cannot carry", () => {
    const { manifest } = buildExportDomain(data({}));
    expect(manifest.excluded).toContain("medical");
    expect(manifest.excluded).toContain("photos");
  });

  it("counts endings that could not be written as a divorce", () => {
    const { manifest } = buildExportDomain(
      data({
        persons: COUPLE,
        relations: [
          R({
            id: "r1",
            source_id: 1,
            person1_id: "p1",
            person2_id: "p2",
            relationship_type: "living_together",
            is_ended: true,
            end_date_raw: "1990",
          }),
        ],
      })
    );
    expect(manifest.relationEndsAsEven).toBe(1);
  });

  it("counts dates that had to be written as phrases", () => {
    const { manifest } = buildExportDomain(
      data({
        persons: [P({ id: "p1", source_id: 1, birth_date_raw: "rond de brand", birth_date: null })],
      })
    );
    expect(manifest.datePhrases).toBe(1);
  });
});

describe("the download filename", () => {
  it("is recognisable a year later", () => {
    expect(exportFileName("De Groot family", "2026-08-04")).toBe("de-groot-family-2026-08-04.ged");
  });

  it("survives a name made entirely of punctuation", () => {
    expect(exportFileName("!!!", "2026-08-04")).toBe("family-tree-2026-08-04.ged");
  });

  it("handles accented and non-Latin names without producing an empty stem", () => {
    expect(exportFileName("Müller", "2026-08-04")).toBe("m-ller-2026-08-04.ged");
    expect(exportFileName("王家", "2026-08-04")).toBe("family-tree-2026-08-04.ged");
  });
});
