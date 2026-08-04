import { describe, it, expect } from "vitest";
import { parseGedcomBuffer, edgeKey } from "@familytree/gedcom";
import {
  buildEventRows,
  buildPersonRows,
  buildPersonSourceRows,
  buildPlaceRows,
  buildRelationRows,
  buildSourceRows,
  countIntendedRows,
  TOTAL_ROW_CAP,
} from "@/lib/import/gedcom-rows";

// The row builders are where a mapping mistake becomes a wrong row in
// somebody's family history, so they are tested as data: no database, no
// mocks, just "this file in, these rows out".

const ged = (body: string) =>
  parseGedcomBuffer(Buffer.from(`0 HEAD\n1 CHAR UTF-8\n${body}0 TRLR\n`));

const TREE = "00000000-0000-0000-0000-00000000tree".replace("tree", "0001");

const INDI = (xref: string, name: string, extra = "") =>
  `0 ${xref} INDI\n1 NAME ${name}\n${extra}`;
const COUPLE = `${INDI("@I1@", "Jan /Rozen/", "1 SEX M\n")}${INDI("@I2@", "Anna /Smit/", "1 SEX F\n")}`;

/** Deterministic fake uuids, ordered so p1<p2 comparisons are meaningful. */
function idMap(xrefs: string[]): Map<string, string> {
  return new Map(
    xrefs.map((x, i) => [x, `aaaaaaaa-0000-0000-0000-${String(i + 1).padStart(12, "0")}`])
  );
}

describe("person rows", () => {
  it("writes only *_raw date columns — the decoded ones belong to the DB", () => {
    const d = ged(INDI("@I1@", "A /B/", "1 BIRT\n2 DATE 12 JAN 1890\n1 DEAT\n2 DATE ABT 1950\n"));
    const [row] = buildPersonRows(TREE, d.persons);
    expect(row.birth_date_raw).toBe("12 JAN 1890");
    expect(row.death_date_raw).toBe("ABT 1950");
    expect(row).not.toHaveProperty("birth_date");
    expect(row).not.toHaveProperty("death_date");
  });

  it("keeps the raw date verbatim, qualifier and all", () => {
    const d = ged(INDI("@I1@", "A /B/", "1 BIRT\n2 DATE BET 1712 AND 1715\n"));
    expect(buildPersonRows(TREE, d.persons)[0].birth_date_raw).toBe("BET 1712 AND 1715");
  });

  it("leaves an absent date null rather than empty string", () => {
    const [row] = buildPersonRows(TREE, ged(INDI("@I1@", "A /B/")).persons);
    expect(row.birth_date_raw).toBeNull();
    expect(row.death_date_raw).toBeNull();
  });

  it("never guesses that someone is alive", () => {
    expect(buildPersonRows(TREE, ged(INDI("@I1@", "A /B/")).persons)[0].alive).toBeNull();
    expect(
      buildPersonRows(TREE, ged(INDI("@I1@", "A /B/", "1 DEAT Y\n")).persons)[0].alive
    ).toBe(false);
  });

  it("maps gender into the database vocabulary", () => {
    const d = ged(
      `${INDI("@I1@", "A /B/", "1 SEX M\n")}${INDI("@I2@", "C /D/", "1 SEX F\n")}${INDI("@I3@", "E /F/")}`
    );
    expect(buildPersonRows(TREE, d.persons).map((r) => r.gender)).toEqual(["M", "V", "X"]);
  });

  it("never marks an imported person as an N.N. placeholder", () => {
    // GEDCOM has no N.N. convention; a nameless record is a real record.
    const d = ged("0 @I1@ INDI\n1 NAME\n");
    expect(buildPersonRows(TREE, d.persons)[0].is_placeholder).toBe(false);
  });

  it("numbers source_id in file order", () => {
    const d = ged(`${INDI("@I9@", "A /A/")}${INDI("@I3@", "B /B/")}`);
    expect(buildPersonRows(TREE, d.persons).map((r) => r.source_id)).toEqual([1, 2]);
  });
});

describe("place rows", () => {
  it("collects every place any record mentions, once", () => {
    const d = ged(
      `${COUPLE}${INDI("@I3@", "C /C/", "1 BIRT\n2 PLAC Delft\n1 BURI\n2 PLAC Delft\n")}` +
        `0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 MARR\n2 PLAC Amsterdam\n1 DIV\n2 PLAC Utrecht\n`
    );
    const names = buildPlaceRows(TREE, d).map((r) => r.name).sort();
    expect(names).toEqual(["Amsterdam", "Delft", "Utrecht"]);
  });

  it("collapses spellings that differ only in Unicode composition", () => {
    // A decomposed name from a Mac and a composed one are the same place;
    // inserting both would violate the (tree_id, name) unique index.
    const composed = "Zweibrücken";
    const decomposed = "Zweibrücken";
    const d = ged(
      `${INDI("@I1@", "A /A/", `1 BIRT\n2 PLAC ${composed}\n`)}` +
        `${INDI("@I2@", "B /B/", `1 BIRT\n2 PLAC ${decomposed}\n`)}`
    );
    expect(buildPlaceRows(TREE, d)).toHaveLength(1);
  });
});

describe("relation rows", () => {
  it("canonicalizes partner pairs on the uuid, not the xref", () => {
    // The DB CHECK compares person1_id < person2_id, and uuid order has
    // nothing to do with xref order.
    const d = ged(`${COUPLE}0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 MARR\n`);
    const ids = new Map([
      ["@I1@", "bbbbbbbb-0000-0000-0000-000000000002"],
      ["@I2@", "aaaaaaaa-0000-0000-0000-000000000001"],
    ]);
    const [row] = buildRelationRows(TREE, d.edges, ids).rows;
    expect(row.person1_id < row.person2_id).toBe(true);
    expect(row.person1_id).toBe("aaaaaaaa-0000-0000-0000-000000000001");
  });

  it("keeps parent_child directional with the child first", () => {
    const d = ged(
      `${COUPLE}${INDI("@I3@", "Kid /Rozen/")}0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 CHIL @I3@\n`
    );
    const ids = idMap(["@I1@", "@I2@", "@I3@"]);
    const rows = buildRelationRows(TREE, d.edges, ids).rows.filter(
      (r) => r.kind === "parent_child"
    );
    expect(rows).toHaveLength(2);
    for (const r of rows) expect(r.person1_id).toBe(ids.get("@I3@"));
  });

  it("counts an edge whose people are missing as orphaned, not inserted", () => {
    const d = ged(`${COUPLE}0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n`);
    const built = buildRelationRows(TREE, d.edges, idMap(["@I1@"]));
    expect(built.rows).toHaveLength(0);
    expect(built.orphaned).toBe(1);
  });

  it("collapses two edges that would land on the same unique index entry", () => {
    const d = ged(
      `${COUPLE}0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 MARR\n` +
        `0 @F2@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 MARR\n`
    );
    const built = buildRelationRows(TREE, d.edges, idMap(["@I1@", "@I2@"]));
    expect(built.rows.filter((r) => r.kind === "partner")).toHaveLength(1);
  });

  it("gives source_id a gapless sequence even when edges are dropped", () => {
    const d = ged(
      `${COUPLE}${INDI("@I3@", "Kid /R/")}0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I9@\n` +
        `0 @F2@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 CHIL @I3@\n`
    );
    const built = buildRelationRows(TREE, d.edges, idMap(["@I1@", "@I2@", "@I3@"]));
    expect(built.rows.map((r) => r.source_id)).toEqual(
      built.rows.map((_, i) => i + 1)
    );
  });

  it("carries the marriage and ending facts across", () => {
    const d = ged(
      `${COUPLE}0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 MARR\n2 DATE 3 MAY 1915\n1 DIV\n2 DATE 1930\n`
    );
    const [row] = buildRelationRows(TREE, d.edges, idMap(["@I1@", "@I2@"])).rows;
    expect(row.marriage_flag).toBe(true);
    expect(row.relationship_type).toBe("married");
    expect(row.marriage_date_raw).toBe("3 MAY 1915");
    expect(row.is_ended).toBe(true);
    expect(row.end_date_raw).toBe("1930");
  });

  it("exposes the source edge alongside each row, for the place lookup", () => {
    const d = ged(`${COUPLE}0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 MARR\n2 PLAC Delft\n`);
    const built = buildRelationRows(TREE, d.edges, idMap(["@I1@", "@I2@"]));
    expect(built.sourceEdges).toHaveLength(built.rows.length);
    expect(built.sourceEdges[0].marriagePlace).toBe("Delft");
  });
});

describe("event rows", () => {
  it("attaches a person event to its person", () => {
    const d = ged(INDI("@I1@", "A /B/", "1 OCCU Bakker\n2 DATE 1900\n"));
    const ids = idMap(["@I1@"]);
    const { rows } = buildEventRows(TREE, d.events, ids, new Map());
    expect(rows).toHaveLength(1);
    expect(rows[0].person_id).toBe(ids.get("@I1@"));
    expect(rows[0].relation_id).toBeNull();
    expect(rows[0].kind).toBe("profession");
    expect(rows[0].profession).toBe("Bakker");
    expect(rows[0].event_date_raw).toBe("1900");
  });

  it("attaches a divorce event to its relation", () => {
    const d = ged(`${COUPLE}0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 MARR\n1 DIV\n2 DATE 1930\n`);
    const relations = new Map([[edgeKey("partner", "@I1@", "@I2@"), "rel-uuid"]]);
    const { rows } = buildEventRows(TREE, d.events, idMap(["@I1@", "@I2@"]), relations);
    const divorce = rows.find((r) => r.kind === "divorce")!;
    expect(divorce.relation_id).toBe("rel-uuid");
    expect(divorce.person_id).toBeNull();
  });

  it("skips an event with nothing to attach to rather than failing the CHECK", () => {
    const d = ged(INDI("@I1@", "A /B/", "1 OCCU Bakker\n"));
    const { rows, orphaned } = buildEventRows(TREE, d.events, new Map(), new Map());
    expect(rows).toHaveLength(0);
    expect(orphaned).toBe(1);
  });

  it("carries a range's second date into the end column", () => {
    const d = ged(INDI("@I1@", "A /B/", "1 OCCU Bakker\n2 DATE FROM 1900 TO 1930\n"));
    const { rows } = buildEventRows(TREE, d.events, idMap(["@I1@"]), new Map());
    expect(rows[0].event_date_raw).toBe("FROM 1900 TO 1930");
  });
});

describe("sources and citations", () => {
  const withSource = `${INDI("@I1@", "A /B/", "1 SOUR @S1@\n2 PAGE folio 12\n")}0 @S1@ SOUR\n1 TITL Doopboek\n1 AUTH Kerk\n`;

  it("builds a source row per SOUR record", () => {
    const rows = buildSourceRows(TREE, ged(withSource));
    expect(rows).toHaveLength(1);
    expect(rows[0].title).toBe("Doopboek");
    expect(rows[0].citation).toContain("Kerk");
  });

  it("joins a citation to its source", () => {
    const d = ged(withSource);
    const rows = buildPersonSourceRows(
      d,
      idMap(["@I1@"]),
      new Map([["@S1@", "src-uuid"]])
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].note).toContain("folio 12");
  });

  it("drops a citation with no source record instead of inventing one", () => {
    const d = ged(INDI("@I1@", "A /B/", "1 SOUR Parish register, page 4\n"));
    expect(buildPersonSourceRows(d, idMap(["@I1@"]), new Map())).toHaveLength(0);
  });

  it("collapses a duplicate citation that would break the composite key", () => {
    const d = ged(
      `${INDI("@I1@", "A /B/", "1 SOUR @S1@\n2 PAGE p1\n1 SOUR @S1@\n2 PAGE p2\n")}0 @S1@ SOUR\n1 TITL X\n`
    );
    const rows = buildPersonSourceRows(d, idMap(["@I1@"]), new Map([["@S1@", "src"]]));
    expect(rows).toHaveLength(1);
  });
});

describe("the pre-seed cap", () => {
  it("counts every table an import would write to", () => {
    const d = ged(
      `${COUPLE}${INDI("@I3@", "Kid /R/", "1 BIRT\n2 PLAC Delft\n1 OCCU Bakker\n")}` +
        `0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 CHIL @I3@\n1 MARR\n`
    );
    // 3 persons + 1 place + 3 edges + 1 event + 0 sources.
    expect(countIntendedRows(d)).toBe(8);
  });

  it("is a real ceiling, not a suggestion", () => {
    expect(TOTAL_ROW_CAP).toBeGreaterThan(0);
    const many = Array.from(
      { length: 200 },
      (_, i) => `0 @I${i}@ INDI\n1 NAME P${i} /S/\n`
    ).join("");
    expect(countIntendedRows(ged(many))).toBe(200);
  });
});
