import { describe, expect, it } from "vitest";
import {
  annotateDuplicates,
  confidenceBucket,
  explanationUsableIn,
  groupHintsByPerson,
  toDecidedItem,
  type HintListItem,
} from "../hint-display";
import type { HintSummary } from "../hints";

function summary(over: Partial<HintSummary> = {}): HintSummary {
  return {
    matched_name: "Willem de Groot",
    birth_year: 1880,
    eventtype: "Geboorte",
    eventplace: "Achtkarspelen",
    sourcetype: "BS Geboorte",
    archive: "AlleFriezen",
    ...over,
  };
}

function hint(over: Partial<Omit<HintListItem, "alsoFor">> = {}): Omit<HintListItem, "alsoFor"> {
  return {
    id: "hint-1",
    personId: "person-1",
    personName: "Willem de Groot",
    score: 65,
    summary: summary(),
    url: "https://www.openarchieven.nl/frl:abc",
    foundAt: "2026-08-10T05:30:00Z",
    externalId: "openarch:frl:abc",
    explanation: null,
    explanationLocale: null,
    ...over,
  };
}

// The explanation is written once and then read back by every finds
// view, including the drawer's FindsSection, which never asks for one of
// its own. So an explanation generated while somebody had the UI in
// English stayed English for every Dutch reader afterwards — the whole
// point of this rule is that a language mismatch reads as "not explained
// yet" rather than as an answer.
describe("explanationUsableIn", () => {
  it("accepts an explanation written in the language being asked for", () => {
    expect(explanationUsableIn("Deze akte past goed.", "nl", "nl")).toBe(true);
  });

  it("rejects one written in the other language", () => {
    expect(explanationUsableIn("This record matches.", "en", "nl")).toBe(false);
    expect(explanationUsableIn("Deze akte past goed.", "nl", "en")).toBe(false);
  });

  it("rejects a row explained before the language was recorded", () => {
    expect(explanationUsableIn("Some older text.", null, "nl")).toBe(false);
  });

  it("rejects a hint with no explanation at all", () => {
    expect(explanationUsableIn(null, null, "nl")).toBe(false);
    expect(explanationUsableIn("", "nl", "nl")).toBe(false);
  });
});

describe("confidenceBucket", () => {
  it("is weak below the bare 40-point floor — 26-39 is unreachable in practice, only floodGuard's 25 cap is", () => {
    expect(confidenceBucket(0)).toBe("weak");
    expect(confidenceBucket(25)).toBe("weak");
    expect(confidenceBucket(39)).toBe("weak");
  });

  it("possible starts exactly at the bare 40-point floor", () => {
    expect(confidenceBucket(40)).toBe("possible");
    expect(confidenceBucket(59)).toBe("possible");
  });

  it("good covers one source-tier or place bonus", () => {
    expect(confidenceBucket(60)).toBe("good");
    expect(confidenceBucket(84)).toBe("good");
  });

  it("strong is source tier and place stacked", () => {
    expect(confidenceBucket(85)).toBe("strong");
    expect(confidenceBucket(100)).toBe("strong");
  });
});

describe("annotateDuplicates", () => {
  it("flags the other person when two rows share an archive record", () => {
    const rows = [
      hint({ id: "a", personId: "p1", personName: "Willem de Groot", externalId: "x:1" }),
      hint({ id: "b", personId: "p2", personName: "Willem de Groot Jr.", externalId: "x:1" }),
    ];
    const out = annotateDuplicates(rows);
    expect(out.find((h) => h.id === "a")?.alsoFor).toEqual(["Willem de Groot Jr."]);
    expect(out.find((h) => h.id === "b")?.alsoFor).toEqual(["Willem de Groot"]);
  });

  it("does not self-flag a person's own two hints on different records", () => {
    const rows = [
      hint({ id: "a", personId: "p1", externalId: "x:1" }),
      hint({ id: "b", personId: "p1", externalId: "x:2" }),
    ];
    const out = annotateDuplicates(rows);
    expect(out.find((h) => h.id === "a")?.alsoFor).toEqual([]);
    expect(out.find((h) => h.id === "b")?.alsoFor).toEqual([]);
  });

  it("leaves alsoFor empty when no record is shared", () => {
    const rows = [hint({ id: "a", externalId: "x:1" })];
    expect(annotateDuplicates(rows)[0].alsoFor).toEqual([]);
  });
});

describe("groupHintsByPerson", () => {
  function item(over: Partial<HintListItem> = {}): HintListItem {
    return { ...hint(over), alsoFor: over.alsoFor ?? [] };
  }

  it("splits weak from the rest within a person's group", () => {
    const groups = groupHintsByPerson([
      item({ id: "strong", personId: "p1", score: 90 }),
      item({ id: "weak", personId: "p1", score: 20 }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].rows.map((r) => r.id)).toEqual(["strong"]);
    expect(groups[0].weakRows.map((r) => r.id)).toEqual(["weak"]);
  });

  it("sorts rows within a group by score desc, then foundAt desc, then id", () => {
    const groups = groupHintsByPerson([
      item({ id: "b", personId: "p1", score: 60, foundAt: "2026-08-01T00:00:00Z" }),
      item({ id: "a", personId: "p1", score: 60, foundAt: "2026-08-02T00:00:00Z" }),
      item({ id: "c", personId: "p1", score: 85 }),
    ]);
    expect(groups[0].rows.map((r) => r.id)).toEqual(["c", "a", "b"]);
  });

  it("orders groups by max score desc, then name, then id", () => {
    const groups = groupHintsByPerson([
      item({ id: "1", personId: "p-low", personName: "Zebra", score: 40 }),
      item({ id: "2", personId: "p-high", personName: "Aaron", score: 90 }),
    ]);
    expect(groups.map((g) => g.personId)).toEqual(["p-high", "p-low"]);
  });

  it("breaks a tied max score by person name", () => {
    const groups = groupHintsByPerson([
      item({ id: "1", personId: "p-z", personName: "Zebra", score: 60 }),
      item({ id: "2", personId: "p-a", personName: "Aaron", score: 60 }),
    ]);
    expect(groups.map((g) => g.personId)).toEqual(["p-a", "p-z"]);
  });

  it("carries the person's birth year from the first row's summary", () => {
    const groups = groupHintsByPerson([
      item({ id: "1", personId: "p1", summary: summary({ birth_year: 1899 }) }),
    ]);
    expect(groups[0].birthYear).toBe(1899);
  });
});

describe("toDecidedItem", () => {
  function decidedRow(over: Partial<Parameters<typeof toDecidedItem>[0]> = {}) {
    return {
      id: "hint-1",
      personId: "person-1",
      score: 65,
      summary: summary(),
      url: "https://www.openarchieven.nl/frl:abc",
      status: "accepted",
      decidedAt: "2026-08-10T05:30:00Z",
      decidedBy: "user-a",
      explanation: null,
      explanationLocale: null,
      ...over,
    };
  }

  it("marks decidedByMe when the viewer made the decision", () => {
    const out = toDecidedItem(decidedRow(), "Willem de Groot", "Anna", "user-a");
    expect(out.decidedByMe).toBe(true);
    expect(out.decidedByName).toBe("Anna");
  });

  it("is false when a different member decided", () => {
    const out = toDecidedItem(
      decidedRow({ decidedBy: "user-b" }),
      "Willem de Groot",
      null,
      "user-a"
    );
    expect(out.decidedByMe).toBe(false);
    expect(out.decidedByName).toBeNull();
  });

  it("is false with no viewer at all — the digest's background reads have none", () => {
    const out = toDecidedItem(decidedRow(), "Willem de Groot", "Anna", null);
    expect(out.decidedByMe).toBe(false);
  });

  it("passes accepted status through and normalizes anything else to dismissed", () => {
    expect(toDecidedItem(decidedRow({ status: "accepted" }), "x", null, null).status).toBe(
      "accepted"
    );
    expect(toDecidedItem(decidedRow({ status: "dismissed" }), "x", null, null).status).toBe(
      "dismissed"
    );
  });

  it("carries a stored explanation through untouched", () => {
    const out = toDecidedItem(
      decidedRow({ explanation: "Place and source line up." }),
      "x",
      null,
      null
    );
    expect(out.explanation).toBe("Place and source line up.");
  });
});
