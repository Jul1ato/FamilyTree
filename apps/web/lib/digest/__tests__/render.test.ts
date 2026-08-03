import { describe, test, expect } from "vitest";
import { buildDigest } from "../render";
import type { ChangeRow } from "@/lib/changes/types";

let seq = 0;
function row(overrides: Partial<ChangeRow> = {}): ChangeRow {
  seq += 1;
  return {
    id: `00000000-0000-0000-0000-${String(seq).padStart(12, "0")}`,
    actor_id: "00000000-0000-0000-0000-0000000000aa",
    actor_name: "Anna",
    is_self: false,
    entity_type: "person",
    entity_id: "00000000-0000-0000-0000-0000000000bb",
    person_id: "00000000-0000-0000-0000-0000000000bb",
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

  test("the subject carries the tree and the volume", () => {
    expect(buildDigest([row(), row()], "en", "De Groot").subject).toBe(
      "De Groot: 2 changes this week"
    );
  });

  test("one change doesn't say \"1 changes\"", () => {
    expect(buildDigest([row()], "en", "De Groot").subject).toBe(
      "De Groot: one change this week"
    );
    expect(buildDigest([row()], "nl", "De Groot").subject).toBe(
      "De Groot: één wijziging deze week"
    );
  });

  test("renders in the recipient's language, not the browser's", () => {
    const d = buildDigest([row({ action: "insert" })], "nl", "De Groot");
    expect(d.headline).toBe("Deze week in De Groot");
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
});

describe("buildDigest line selection", () => {
  test("deletions outrank everything, then imports, then relations", () => {
    const d = buildDigest(
      [
        row({ action: "update", person_name: "Ordinary" }),
        row({ action: "insert", person_name: "New" }),
        row({
          action: "update",
          entity_type: "relation",
          entity_label: "partner",
          person_name: "Linked",
          related_person_name: "Pair",
        }),
        row({ action: "delete", person_name: "Gone" }),
        row({ action: "import", entity_type: "tree", changes: { persons: 3, relations: 2 } }),
      ],
      "en",
      "T"
    );
    expect(d.lines[0].sentence).toContain("Gone");
    expect(d.lines[1].sentence).toContain("imported");
    expect(d.lines[2].sentence).toContain("Linked");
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
