import { describe, expect, it } from "vitest";
import { searchPersons, type SearchablePerson } from "../persons";

// A small cast drawn from the shapes the real registers produce: the
// same first name four times over, a surname spelled three ways, a
// tussenvoegsel, an undated person, and a placeholder.
function person(
  id: string,
  name: string,
  extra: Partial<SearchablePerson> = {}
): SearchablePerson {
  const parts = name.split(" ");
  return {
    id,
    name,
    firstName: parts[0] ?? "",
    surname: parts[parts.length - 1] ?? "",
    ...extra,
  };
}

const PEOPLE: SearchablePerson[] = [
  person("p1", "Jan Jansen", { birth: "1890-04-12", death: "1961-02-01" }),
  person("p2", "Jan Jansen", { birth: "1850-01-01", death: "1912-06-30" }),
  person("p3", "Jan Jansen", { birth: "1920-11-03" }),
  person("p4", "Jan Jansen"), // no dates recorded at all
  person("p5", "Johannes Janssen", { birth: "1889-07-19" }),
  person("p6", "Willem de Groot", {
    firstName: "Willem",
    surname: "Groot",
    birth: "1901-03-02",
  }),
  person("p7", "Cornelia Groote", { birth: "1898-05-05" }),
  person("p8", "Hendrik Meijer", { birth: "1875-09-09" }),
  person("p9", "Hendrika Meyer", { birth: "1877-01-20" }),
  person("p10", "Pieter van Wijngaarden", {
    firstName: "Pieter",
    surname: "Wijngaarden",
    middleName: "van",
    birth: "1866-12-24",
  }),
  person("p11", "Jan", { birth: "1905-01-01" }),
  person("p12", "Grietje Bakker", { birth: "1902-08-08" }),
  person("p13", "Anna Vermeulen", { nickname: "Antje", birth: "1911-04-04" }),
];

const ids = (raw: string, limit = 20) =>
  searchPersons(PEOPLE, raw, { limit }).map((h) => h.person.id);

describe("spelling variants", () => {
  it("finds Jansen when the user types Janszen", () => {
    // The headline case. Same family, two clerks, one search.
    expect(ids("Janszen")).toContain("p1");
  });

  it("finds Janssen from Jansen and the other way round", () => {
    expect(ids("Jansen")).toContain("p5");
    expect(ids("Janssen")).toContain("p1");
  });

  it("finds Meyer when the user types Meijer", () => {
    const found = ids("Meijer");
    expect(found).toContain("p8");
    expect(found).toContain("p9");
  });

  it("finds Groot when the user types Groote", () => {
    expect(ids("Groote")).toContain("p6");
  });

  it("survives a transposed pair of letters", () => {
    expect(ids("Jasnen")).toContain("p1");
  });

  it("survives a dropped letter in a long name", () => {
    expect(ids("Wijngarden")).toContain("p10");
  });

  it("ignores accents in either direction", () => {
    expect(ids("Gróót")).toContain("p6");
  });

  it("still refuses a name that is simply different", () => {
    expect(ids("Vermeulen")).toEqual(["p13"]);
    expect(ids("Bakker")).toEqual(["p12"]);
  });

  it("finds the full name from an abbreviated patronymic", () => {
    // "Jansz" is what the clerk wrote for "Janszoon". Reachable only by
    // the phonetic-prefix tier: it is two edits from "Jansen", which is
    // over budget at five characters.
    expect(ids("Jansz")).toContain("p1");
  });

  it("does not let phonetic prefixes match unrelated names", () => {
    // The regression this guards: "groot" keys to 472 and "geertrui" to
    // 4727, so the phonetic key of one is a prefix of the other while
    // the words share nothing but a G and an R. An abbreviation shares
    // its opening letters with the word it abbreviates; a coincidence
    // does not.
    const people: SearchablePerson[] = [
      person("g1", "Willem de Groot", { firstName: "Willem", surname: "Groot" }),
      person("g2", "Geertruï Bröker", {
        firstName: "Geertruï",
        surname: "Bröker",
      }),
    ];
    expect(searchPersons(people, "de Groot").map((h) => h.person.id)).toEqual([
      "g1",
    ]);
  });
});

describe("ranking", () => {
  it("puts the literal spelling above the variant spellings", () => {
    // p5 is "Janssen" — a real hit for "Jansen", but never the first one
    // while people actually spelled Jansen exist.
    const found = ids("Jansen");
    expect(found[0]).not.toBe("p5");
    expect(found.indexOf("p1")).toBeLessThan(found.indexOf("p5"));
  });

  it("prefers the person whose whole name is what was typed", () => {
    // "Jan" the person, over the four Jan Jansens.
    expect(ids("Jan")[0]).toBe("p11");
  });

  it("marks a variant hit as fuzzy and a literal hit as not", () => {
    const hits = searchPersons(PEOPLE, "Janszen");
    const jansen = hits.find((h) => h.person.id === "p1");
    expect(jansen?.fuzzy).toBe(true);
    expect(jansen?.matchedText).toBe("jansen");

    const literal = searchPersons(PEOPLE, "Jansen").find(
      (h) => h.person.id === "p1"
    );
    expect(literal?.fuzzy).toBe(false);
    expect(literal?.matchedText).toBeNull();
  });

  it("is stable — the same query twice gives the same order", () => {
    expect(ids("Jan Jansen")).toEqual(ids("Jan Jansen"));
  });
});

describe("multi-word queries", () => {
  it("requires every real term to match", () => {
    // Not "every Jan": a query with a surname in it means the surname.
    expect(ids("Jan Vermeulen")).toEqual([]);
  });

  it("treats a tussenvoegsel as optional", () => {
    // The archives file this man under both "de Groot" and "Groot".
    expect(ids("de Groot")).toContain("p6");
    expect(ids("Groot")).toContain("p6");
    expect(ids("Willem Groot")).toContain("p6");
  });

  it("searches a query that is nothing but a particle", () => {
    expect(ids("van")).toContain("p10");
  });

  it("matches an initial against a first name", () => {
    expect(ids("J Jansen")).toContain("p1");
  });

  it("does not let a one-letter term match by sound or typo", () => {
    // An initial that matched fuzzily would match most of the tree.
    expect(ids("Z Jansen")).toEqual([]);
  });

  it("copes with a name pasted in filing order", () => {
    expect(ids("Groot, Willem de")).toContain("p6");
  });
});

describe("years", () => {
  it("reads a bare year as a date, not as text", () => {
    const found = ids("Jan 1890");
    expect(found[0]).toBe("p1");
  });

  it("excludes people whose recorded year contradicts the query", () => {
    // The 1850 and 1920 Jan Jansens are different men and must go.
    const found = ids("Jan Jansen 1890");
    expect(found).toContain("p1");
    expect(found).not.toContain("p2");
    expect(found).not.toContain("p3");
  });

  it("keeps people with no recorded date, ranked below the confirmed", () => {
    // Undated is not disproved. Hiding p4 here would be hiding data.
    const found = ids("Jan Jansen 1890");
    expect(found).toContain("p4");
    expect(found.indexOf("p1")).toBeLessThan(found.indexOf("p4"));
  });

  it("allows a year or two of drift", () => {
    // p5 was born 1889; a search for 1890 should still reach him.
    expect(ids("Janssen 1890")).toContain("p5");
  });

  it("refuses drift beyond the tolerance", () => {
    expect(ids("Janssen 1895")).not.toContain("p5");
  });

  it("matches a death year as readily as a birth year", () => {
    expect(ids("Jansen 1961")).toContain("p1");
  });

  it("honours an explicit birth sigil", () => {
    expect(ids("Jansen *1961")).not.toContain("p1");
    expect(ids("Jansen *1890")).toContain("p1");
  });

  it("honours an explicit death sigil", () => {
    expect(ids("Jansen †1961")).toContain("p1");
    expect(ids("Jansen d:1961")).toContain("p1");
    expect(ids("Jansen +1890")).not.toContain("p1");
  });

  it("reads a range", () => {
    const found = ids("Jansen 1885-1895");
    expect(found).toContain("p1");
    expect(found).toContain("p5");
    expect(found).not.toContain("p2");
  });

  it("answers a query that is only a year", () => {
    const found = ids("1890");
    expect(found).toContain("p1");
    // Nobody undated: a question about dates is not answered by a
    // person who has none.
    expect(found).not.toContain("p4");
  });

  it("reports which year matched", () => {
    const hit = searchPersons(PEOPLE, "Jansen 1961")[0];
    expect(hit.matchedYear).toBe(1961);
  });

  it("does not mistake a hyphenated name for a range", () => {
    expect(() => ids("Jan-Willem")).not.toThrow();
    expect(ids("Jan-Willem")).toEqual([]);
  });
});

describe("edges", () => {
  it("returns nothing for an empty query rather than everyone", () => {
    expect(ids("")).toEqual([]);
    expect(ids("   ")).toEqual([]);
  });

  it("returns nothing for punctuation only", () => {
    expect(ids("...")).toEqual([]);
  });

  it("honours the limit", () => {
    expect(ids("Jan", 2)).toHaveLength(2);
  });

  it("honours an exclude predicate", () => {
    const found = searchPersons(PEOPLE, "Jan", {
      exclude: (p) => p.id === "p11",
    }).map((h) => h.person.id);
    expect(found).not.toContain("p11");
  });

  it("searches nicknames", () => {
    expect(ids("Antje")).toContain("p13");
  });

  it("copes with a person carrying no name at all", () => {
    const withBlank = [...PEOPLE, { id: "px", name: "" }];
    expect(() => searchPersons(withBlank, "Jan")).not.toThrow();
  });
});

describe("scale", () => {
  it("stays interactive on a tree the size of the real one", () => {
    // 13,000 people is the production tree. The search runs on every
    // keystroke behind a deferred value, so the budget is a frame, not a
    // second — this asserts the loose bound that catches an accidental
    // quadratic, not a benchmark.
    const first = ["Jan", "Willem", "Cornelis", "Hendrik", "Anna", "Maria"];
    const last = ["Jansen", "de Groot", "Meijer", "Bakker", "Vermeulen"];
    const many: SearchablePerson[] = [];
    for (let i = 0; i < 13000; i++) {
      const name = `${first[i % first.length]} ${last[i % last.length]}`;
      many.push(person(`b${i}`, name, { birth: `${1800 + (i % 150)}-01-01` }));
    }

    // Warm the index build out of the measurement — it happens once per
    // payload, not once per keystroke.
    searchPersons(many, "x", { limit: 20 });

    const started = performance.now();
    for (const q of ["Janszen", "Willem de Groot", "Meijer 1890", "Corne"]) {
      searchPersons(many, q, { limit: 20 });
    }
    const perQuery = (performance.now() - started) / 4;
    expect(perQuery).toBeLessThan(120);
  });
});
