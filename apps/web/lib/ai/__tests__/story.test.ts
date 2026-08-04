import { describe, test, expect } from "vitest";
import { selectProtagonist, dossierIsThin, type StoryDossier } from "../story";
import type { TreePayload, TreePerson } from "@/lib/tree/types";

// The two decisions the weekly story makes before a single token is
// generated: who it is about, and whether there is enough to say. Both
// are pure, both are the parts that can quietly go wrong for months
// (the same ancestor every week; 400 words about a name and nothing
// else), and neither needs an API key to check.

function person(over: Partial<TreePerson> & { id: string }): TreePerson {
  return {
    name: "Test Person",
    gender: "X",
    nickname: "",
    firstName: "",
    middleName: "",
    surname: "",
    birth: "1850",
    birthRaw: null,
    birthPlace: null,
    death: "1910",
    deathRaw: null,
    deathPlace: null,
    alive: false,
    notes: null,
    isPlaceholder: false,
    hidden: false,
    avatarPath: null,
    avatarUrl: null,
    updatedAt: "",
    ...over,
  };
}

function payloadOf(persons: TreePerson[]): TreePayload {
  return { persons, relations: [] };
}

const TREE = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const WEEK = "2026-08-03T00:00:00.000Z";

// Ten plausible ancestors, ids stable across runs.
const CROWD = Array.from({ length: 10 }, (_, i) =>
  person({ id: `1111111${i}-1111-1111-1111-111111111111`, name: `Person ${i}` })
);

describe("selectProtagonist — who is eligible", () => {
  test("only the dead", () => {
    const chosen = selectProtagonist(
      payloadOf([
        person({ id: "a", alive: true, name: "Living" }),
        person({ id: "b", alive: false, name: "Deceased" }),
      ]),
      TREE,
      WEEK,
      []
    );
    expect(chosen?.name).toBe("Deceased");
  });

  // "Nobody recorded a status" is not "this person has died". For a
  // second cousin nobody has updated since 1998, the safe reading of
  // silence is that they are alive.
  test("an unknown status is not eligible", () => {
    const chosen = selectProtagonist(
      payloadOf([person({ id: "a", alive: null })]),
      TREE,
      WEEK,
      []
    );
    expect(chosen).toBeNull();
  });

  test("N.N. placeholders are not eligible", () => {
    const chosen = selectProtagonist(
      payloadOf([person({ id: "a", isPlaceholder: true })]),
      TREE,
      WEEK,
      []
    );
    expect(chosen).toBeNull();
  });

  test("a nameless row is not eligible", () => {
    const chosen = selectProtagonist(
      payloadOf([person({ id: "a", name: "   " })]),
      TREE,
      WEEK,
      []
    );
    expect(chosen).toBeNull();
  });

  test("no birth and no death date means nothing to hang a story on", () => {
    const chosen = selectProtagonist(
      payloadOf([person({ id: "a", birth: null, death: null })]),
      TREE,
      WEEK,
      []
    );
    expect(chosen).toBeNull();
  });

  test("an empty tree yields null rather than throwing", () => {
    expect(selectProtagonist(payloadOf([]), TREE, WEEK, [])).toBeNull();
  });
});

describe("selectProtagonist — determinism and rotation", () => {
  // This is what makes a re-fired workflow a retry rather than a second,
  // different email about a different ancestor.
  test("the same week picks the same person, every time", () => {
    const first = selectProtagonist(payloadOf(CROWD), TREE, WEEK, []);
    for (let i = 0; i < 5; i += 1) {
      expect(selectProtagonist(payloadOf(CROWD), TREE, WEEK, [])?.id).toBe(
        first?.id
      );
    }
  });

  test("payload order doesn't change the answer", () => {
    const forwards = selectProtagonist(payloadOf(CROWD), TREE, WEEK, []);
    const backwards = selectProtagonist(
      payloadOf([...CROWD].reverse()),
      TREE,
      WEEK,
      []
    );
    expect(backwards?.id).toBe(forwards?.id);
  });

  test("two trees don't get the same index on the same week", () => {
    const a = selectProtagonist(payloadOf(CROWD), TREE, WEEK, []);
    const b = selectProtagonist(
      payloadOf(CROWD),
      "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
      WEEK,
      []
    );
    // Not a guarantee for any particular pair, but these two constants
    // are chosen to differ — a change that makes them collide means the
    // tree id stopped feeding the hash.
    expect(b?.id).not.toBe(a?.id);
  });

  test("recent subjects are excluded", () => {
    const first = selectProtagonist(payloadOf(CROWD), TREE, WEEK, []);
    const second = selectProtagonist(payloadOf(CROWD), TREE, WEEK, [
      first!.id,
    ]);
    expect(second).not.toBeNull();
    expect(second!.id).not.toBe(first!.id);
  });

  test("eight weeks running never repeats a subject", () => {
    const seen: string[] = [];
    for (let week = 0; week < 8; week += 1) {
      const chosen = selectProtagonist(
        payloadOf(CROWD),
        TREE,
        `2026-0${week + 1}-01T00:00:00.000Z`,
        seen
      );
      expect(chosen).not.toBeNull();
      expect(seen).not.toContain(chosen!.id);
      seen.push(chosen!.id);
    }
    expect(new Set(seen).size).toBe(8);
  });

  test("a tree whose whole cast is in the exclusion list yields null", () => {
    const chosen = selectProtagonist(
      payloadOf(CROWD),
      TREE,
      WEEK,
      CROWD.map((p) => p.id)
    );
    expect(chosen).toBeNull();
  });
});

describe("dossierIsThin", () => {
  const bare: StoryDossier = {
    subject: {
      name: "Willem de Groot",
      gender: "M",
      birth: "1850",
      birthPlace: null,
      death: "1910",
      deathPlace: null,
      notes: null,
    },
    events: [],
    occupations: [],
    parents: [],
    partners: [],
    children: [],
    siblings: [],
    livingRelativesOmitted: 0,
  };

  test("a name and two years is not a story", () => {
    expect(dossierIsThin(bare)).toBe(true);
  });

  test("a couple of places and a trade is enough to start", () => {
    expect(
      dossierIsThin({
        ...bare,
        subject: { ...bare.subject, birthPlace: "Winterswijk", deathPlace: "Aalten" },
        occupations: ["wheelwright"],
      })
    ).toBe(false);
  });

  test("notes alone count double — they are the richest field there is", () => {
    expect(
      dossierIsThin({
        ...bare,
        subject: { ...bare.subject, notes: "Emigrated to Michigan in 1881." },
        occupations: ["farmer"],
      })
    ).toBe(false);
  });

  test("a handful of relatives is enough", () => {
    expect(
      dossierIsThin({
        ...bare,
        children: [
          { name: "A", birth: null, death: null },
          { name: "B", birth: null, death: null },
          { name: "C", birth: null, death: null },
        ],
      })
    ).toBe(false);
  });
});
