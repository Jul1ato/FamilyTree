import { describe, test, expect } from "vitest";
import { buildDigest } from "../render";
import type { ChangeRow } from "@/lib/changes/types";

let seq = 0;
function row(overrides: Partial<ChangeRow> = {}): ChangeRow {
  seq += 1;
  const n = String(seq).padStart(12, "0");
  return {
    id: `00000000-0000-0000-0000-${n}`,
    actor_id: "00000000-0000-0000-0000-0000000000aa",
    actor_name: "Anna",
    is_self: false,
    entity_type: "person",
    // Distinct per row unless a test deliberately says otherwise: rows
    // that share an entity_id are folded into one outcome by
    // coalesce.ts, which is the behaviour those tests check for.
    entity_id: `10000000-0000-0000-0000-${n}`,
    person_id: `10000000-0000-0000-0000-${n}`,
    person_name: "Jan",
    related_person_id: null,
    related_person_name: null,
    entity_label: null,
    action: "update",
    changes: null,
    is_sensitive: false,
    created_at: "2026-07-21T10:00:00Z",
    ...overrides,
  };
}

describe("buildDigest counts", () => {
  test("splits the week into added / edited / removed", () => {
    const d = buildDigest(
      [
        row({ action: "insert" }),
        row({ action: "insert" }),
        row({ action: "update" }),
        row({ action: "delete" }),
        row({ action: "import", entity_type: "tree" }),
      ],
      "en",
      "De Groot"
    );
    // import counts as an addition — 13k people arriving is not an "edit".
    expect(d.countsLine).toBe("3 added · 1 edited · 1 removed");
    expect(d.total).toBe(5);
  });

  // The bug this whole redesign exists for: the log said nine additions
  // and the tree had gained one person.
  test("counts what survived the week, not what was written to the log", () => {
    const churned = (entity: string) => [
      row({ entity_id: entity, person_id: entity, action: "insert" }),
      row({ entity_id: entity, person_id: entity, action: "delete" }),
    ];
    const d = buildDigest(
      [
        ...churned("aaa"),
        ...churned("bbb"),
        row({ action: "insert", person_name: "Meike" }),
      ],
      "en",
      "T"
    );
    expect(d.countsLine).toBe("1 added · 0 edited · 0 removed");
    expect(d.total).toBe(1);
  });

  test("the subject carries the tree and the volume", () => {
    expect(buildDigest([row(), row()], "en", "De Groot").subject).toBe(
      "De Groot: 2 changes"
    );
  });

  test("one change doesn't say \"1 changes\"", () => {
    expect(buildDigest([row()], "en", "De Groot").subject).toBe(
      "De Groot: one change"
    );
    expect(buildDigest([row()], "nl", "De Groot").subject).toBe(
      "De Groot: één wijziging"
    );
  });

  test("renders in the recipient's language, not the browser's", () => {
    const d = buildDigest([row({ action: "insert" })], "nl", "De Groot");
    expect(d.headline).toBe("Nieuw in De Groot");
    expect(d.lines[0].sentence).toBe("Anna voegde Jan toe");
  });
});

describe("buildDigest actors", () => {
  test("ranks the three busiest, most active first", () => {
    const rows = [
      ...Array.from({ length: 3 }, () =>
        row({ actor_id: "a", actor_name: "Anna" })
      ),
      ...Array.from({ length: 5 }, () => row({ actor_id: "b", actor_name: "Bram" })),
      row({ actor_id: "c", actor_name: "Cato" }),
      row({ actor_id: "d", actor_name: "Dirk" }),
    ];
    expect(buildDigest(rows, "en", "T").actorsLine).toBe(
      "Most active: Bram, Anna, Cato"
    );
  });

  // actor_name is a per-row snapshot; grouping on it would list someone
  // who renamed themselves mid-week twice.
  test("groups on the account, not the snapshotted name", () => {
    const d = buildDigest(
      [
        row({ actor_id: "a", actor_name: "Anna" }),
        row({ actor_id: "a", actor_name: "Anna de Groot" }),
      ],
      "en",
      "T"
    );
    expect(d.actorsLine).toBe("Most active: Anna");
  });

  test("a deleted account is named, not dropped", () => {
    expect(
      buildDigest([row({ actor_id: null, actor_name: null })], "en", "T").actorsLine
    ).toBe("Most active: A former member");
  });

  test("a resolved name replaces the empty snapshot everywhere", () => {
    const d = buildDigest(
      [row({ actor_id: "u1", actor_name: null, action: "insert" })],
      "en",
      "T",
      { actorNames: new Map([["u1", "julian"]]) }
    );
    expect(d.lines[0].sentence).toBe("julian added Jan");
    expect(d.actorsLine).toBe("Most active: julian");
  });

  // "Most active: A member, julian" is the line that made this email
  // read as machine output.
  test("an account nobody can name is left out of the tally", () => {
    const d = buildDigest(
      [
        row({ actor_id: "u1", actor_name: null }),
        row({ actor_id: "u2", actor_name: "Anna" }),
      ],
      "en",
      "T"
    );
    expect(d.actorsLine).toBe("Most active: Anna");
  });

  // Half a member's rows carry the snapshot and half don't; calling
  // them "Julian" in one line and "julian" in the next reads like two
  // people who happen to share a tree.
  test("one member is one name, everywhere in the email", () => {
    const d = buildDigest(
      [
        row({ actor_id: "u1", actor_name: "Julian", action: "insert", person_name: "A" }),
        row({ actor_id: "u1", actor_name: null, action: "insert", person_name: "B" }),
      ],
      "en",
      "T",
      { actorNames: new Map([["u1", "julian"]]) }
    );
    expect(d.lines.map((l) => l.sentence)).toEqual([
      "Julian added A",
      "Julian added B",
    ]);
    expect(d.actorsLine).toBe("Most active: Julian");
  });

  test("no names at all means no line, not an empty one", () => {
    const d = buildDigest([row({ actor_id: "u1", actor_name: null })], "en", "T");
    expect(d.actorsLine).toBeNull();
  });
});

describe("buildDigest line selection", () => {
  test("new people lead, then the links that place them, then removals", () => {
    const d = buildDigest(
      [
        row({ action: "update", person_name: "Ordinary" }),
        row({ action: "insert", person_name: "New" }),
        row({
          action: "insert",
          entity_type: "relation",
          entity_label: "partner",
          person_name: "Linked",
          related_person_name: "Pair",
        }),
        row({ action: "delete", person_name: "Gone" }),
        row({
          action: "import",
          entity_type: "tree",
          changes: { persons: 3, relations: 2 },
        }),
      ],
      "en",
      "T"
    );
    expect(d.lines[0].sentence).toContain("imported");
    expect(d.lines[1].sentence).toContain("New");
    expect(d.lines[2].sentence).toContain("Linked");
    expect(d.lines[3].sentence).toContain("Gone");
    expect(d.lines[4].sentence).toContain("Ordinary");
  });

  test("caps the quoted changes and counts the rest", () => {
    const rows = Array.from({ length: 12 }, (_, i) =>
      row({ created_at: `2026-07-2${i % 8}T10:00:00Z` })
    );
    const d = buildDigest(rows, "en", "T");
    expect(d.lines).toHaveLength(8);
    expect(d.moreLine).toBe("…and 4 more changes");
  });

  test("no \"and 1 more changes\"", () => {
    const rows = Array.from({ length: 9 }, () => row());
    expect(buildDigest(rows, "en", "T").moreLine).toBe("…and one more change");
  });

  test("nothing left over means no trailing line", () => {
    expect(buildDigest([row()], "en", "T").moreLine).toBeNull();
  });

  // Nine rows that fold into three lines are not "…and six more".
  test("the overflow counts lines, not log rows", () => {
    const rows = Array.from({ length: 9 }, (_, i) =>
      row({ entity_id: "same", person_id: "same", created_at: `2026-07-2${i}T10:00:00Z` })
    );
    const d = buildDigest(rows, "en", "T");
    expect(d.lines).toHaveLength(1);
    expect(d.moreLine).toBeNull();
  });
});

describe("buildDigest coalescing", () => {
  test("the same sentence three times is one line with a count", () => {
    const edge = (id: string) =>
      row({
        entity_type: "relation",
        entity_label: "parent_child",
        entity_id: id,
        action: "insert",
        person_id: "child",
        person_name: "Romeijn",
        related_person_id: "parent",
        related_person_name: "Meike",
      });
    const d = buildDigest([edge("r1"), edge("r2"), edge("r3")], "en", "T");
    expect(d.lines).toHaveLength(1);
    expect(d.lines[0].sentence).toBe(
      "Anna made Meike a parent of Romeijn (3×)"
    );
  });

  test("someone added and removed again is said once, quietly", () => {
    const d = buildDigest(
      [
        row({ entity_id: "p1", person_id: "p1", action: "insert", person_name: "Romeijn" }),
        row({ entity_id: "p1", person_id: "p1", action: "delete", person_name: "Romeijn" }),
        row({ action: "insert", person_name: "Meike" }),
      ],
      "en",
      "T"
    );
    expect(d.lines.map((l) => l.sentence)).toEqual([
      "Anna added Meike",
      "Romeijn was briefly added and removed again",
    ]);
  });

  // A relation linked and unlinked again is housekeeping. The person it
  // was attached to is not.
  test("a link that came and went is not news at all", () => {
    const d = buildDigest(
      [
        row({
          entity_type: "relation",
          entity_id: "r1",
          entity_label: "partner",
          action: "insert",
          person_name: "A",
          related_person_name: "B",
        }),
        row({
          entity_type: "relation",
          entity_id: "r1",
          entity_label: "partner",
          action: "delete",
          person_name: "A",
          related_person_name: "B",
        }),
        row({ action: "insert", person_name: "Meike" }),
      ],
      "en",
      "T"
    );
    expect(d.lines).toHaveLength(1);
    expect(d.lines[0].sentence).toBe("Anna added Meike");
  });

  test("a week that nets to nothing is a week the caller skips", () => {
    const d = buildDigest(
      [
        row({ entity_id: "p1", person_id: "p1", action: "insert" }),
        row({ entity_id: "p1", person_id: "p1", action: "delete" }),
      ],
      "en",
      "T"
    );
    expect(d.total).toBe(0);
  });
});

describe("buildDigest details", () => {
  test("quotes what actually changed", () => {
    const d = buildDigest(
      [row({ changes: { nickname: { o: "", n: "Jantje" } } })],
      "en",
      "T"
    );
    expect(d.lines[0].details).toEqual(["Nickname: — → Jantje"]);
  });

  test("a creation shows the value, not an arrow from nothing", () => {
    const d = buildDigest(
      [row({ action: "insert", changes: { surname: { n: "de Groot" } } })],
      "en",
      "T"
    );
    expect(d.lines[0].details).toEqual(["Surname: de Groot"]);
  });

  // "Anna added Romeijn Jack van Beek" / "Full name: Romeijn Jack van
  // Beek" / "First: Romeijn Jack" — three lines, one fact, and the
  // birth year pushed out of the email.
  test("a creation doesn't spell the name back at the reader", () => {
    const d = buildDigest(
      [
        row({
          action: "insert",
          person_name: "Romeijn Jack van Beek",
          changes: {
            name: { n: "Romeijn Jack van Beek" },
            firstname: { n: "Romeijn Jack" },
            birthdate: { n: "1901-04-02" },
          },
        }),
      ],
      "en",
      "T"
    );
    expect(d.lines[0].details).toEqual(["Birthdate: 1901-04-02"]);
  });

  test("a field created empty is not a fact about anyone", () => {
    const d = buildDigest(
      [row({ action: "insert", changes: { nickname: { n: "" } } })],
      "en",
      "T"
    );
    expect(d.lines[0].details).toEqual([]);
  });

  test("keeps at most two diff lines per change", () => {
    const d = buildDigest(
      [
        row({
          changes: {
            name: { o: "a", n: "b" },
            nickname: { o: "c", n: "d" },
            surname: { o: "e", n: "f" },
          },
        }),
      ],
      "en",
      "T"
    );
    expect(d.lines[0].details).toHaveLength(2);
  });

  test("notes are reported as edited, never quoted", () => {
    const d = buildDigest([row({ changes: { notes: { changed: true } } })], "en", "T");
    expect(d.lines[0].details).toEqual(["Notes: edited"]);
  });

  // The one thing this feature must never do is put a diagnosis in
  // someone's inbox.
  test("a medical row carries the redaction note and nothing else", () => {
    const d = buildDigest(
      [
        row({
          entity_type: "medical_condition",
          action: "insert",
          is_sensitive: true,
          changes: { diagnosis: { o: "x", n: "y" } },
        }),
      ],
      "en",
      "T"
    );
    expect(d.lines[0].sentence).toBe("Anna added a medical record for Jan");
    expect(d.lines[0].details).toEqual([
      "The details of medical records are deliberately kept out of the history.",
    ]);
    expect(JSON.stringify(d)).not.toContain("diagnosis");
  });

  test("an import summarises its own size", () => {
    const d = buildDigest(
      [
        row({
          entity_type: "tree",
          action: "import",
          changes: { persons: 1300, relations: 2400 },
        }),
      ],
      "en",
      "T"
    );
    expect(d.lines[0].details).toEqual(["1300 people · 2400 relations"]);
  });
});

describe("buildDigest AI summary", () => {
  test("absent unless the caller passes one", () => {
    expect(buildDigest([row()], "en", "T").ai).toBeNull();
    expect(buildDigest([row()], "en", "T", { aiSummary: null }).ai).toBeNull();
    expect(buildDigest([row()], "en", "T", { aiSummary: [] }).ai).toBeNull();
  });

  test("carries its own disclosure, in the reader's language", () => {
    const d = buildDigest([row()], "nl", "T", { aiSummary: ["Een zin."] });
    expect(d.ai).toEqual({
      paragraphs: ["Een zin."],
      label: "Samengevat door AI",
      disclaimer: expect.stringContaining("AI-model"),
    });
  });

  // The inbox preview is the first exposure, so it discloses too.
  test("the preheader says so before anything is opened", () => {
    const withAi = buildDigest([row()], "en", "T", { aiSummary: ["A sentence."] });
    expect(withAi.preheader.toLowerCase()).toContain("ai");
    expect(buildDigest([row()], "en", "T").preheader).toBe(
      "0 added · 1 edited · 0 removed"
    );
  });
});

describe("buildDigest edge cases", () => {
  test("an empty week produces a zero total the caller can skip on", () => {
    const d = buildDigest([], "en", "T");
    expect(d.total).toBe(0);
    expect(d.lines).toEqual([]);
    expect(d.actorsLine).toBeNull();
  });

  test("doesn't reorder the caller's array", () => {
    const rows = [row({ action: "update" }), row({ action: "delete" })];
    const before = rows.map((r) => r.id);
    buildDigest(rows, "en", "T");
    expect(rows.map((r) => r.id)).toEqual(before);
  });

  test("the tree name reaches subject, headline and footer", () => {
    const d = buildDigest([row()], "en", "Familie Ø");
    expect(d.subject).toContain("Familie Ø");
    expect(d.headline).toContain("Familie Ø");
    expect(d.footer).toContain("Familie Ø");
  });
});
