import { describe, test, expect, vi, beforeEach } from "vitest";
import type { ChangeRow } from "@/lib/changes/types";

// What the model is allowed to see, and what it is allowed to come back
// with. Both halves are the parts that can go quietly wrong for months —
// a filter that stops filtering, an answer nobody validated — and
// neither needs an API key to check.

const { complete } = vi.hoisted(() => ({ complete: vi.fn() }));

vi.mock("../complete", () => ({ complete }));

const { buildDigestSummaryInput, generateDigestSummary } = await import(
  "../digest-summary"
);

const WINDOW = {
  since: new Date("2026-08-01T00:00:00.000Z"),
  until: new Date("2026-08-08T00:00:00.000Z"),
};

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
    entity_id: `10000000-0000-0000-0000-${n}`,
    person_id: `10000000-0000-0000-0000-${n}`,
    person_name: "Jan",
    related_person_id: null,
    related_person_name: null,
    entity_label: null,
    action: "update",
    changes: null,
    is_sensitive: false,
    created_at: new Date(
      Date.UTC(2026, 7, 3, 10, 0, 0) + seq * 1000
    ).toISOString(),
    ...overrides,
  };
}

describe("buildDigestSummaryInput", () => {
  test("sends the sentences the reader will see, in their language", () => {
    const input = buildDigestSummaryInput(
      [row({ action: "insert", person_name: "Meike" })],
      "nl",
      "De Groot",
      WINDOW
    );
    expect(input?.tree).toBe("De Groot");
    expect(input?.period).toEqual({ from: "2026-08-01", to: "2026-08-08" });
    expect(input?.changes[0].what).toBe("Anna voegde Meike toe");
    expect(input?.totals).toEqual({ added: 1, edited: 0, removed: 0 });
  });

  test("a repeated sentence is one item that says how many", () => {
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
    const input = buildDigestSummaryInput(
      [edge("r1"), edge("r2")],
      "en",
      "T",
      WINDOW
    );
    expect(input?.changes).toHaveLength(1);
    expect(input?.changes[0].occurrences).toBe(2);
  });

  // The one mistake that cannot be taken back once it is in an inbox.
  test("nothing medical is ever put in front of the model", () => {
    const input = buildDigestSummaryInput(
      [
        row({
          entity_type: "medical_condition",
          action: "insert",
          is_sensitive: true,
          changes: { diagnosis: { n: "something private" } },
        }),
        row({
          entity_type: "medical_document",
          action: "insert",
          is_sensitive: false,
        }),
        row({ action: "insert", person_name: "Meike" }),
      ],
      "en",
      "T",
      WINDOW
    );
    expect(input?.changes).toHaveLength(1);
    const serialized = JSON.stringify(input);
    expect(serialized).not.toContain("something private");
    expect(serialized).not.toContain("medical");
  });

  test("a sensitive row is dropped even when it isn't a medical entity", () => {
    const input = buildDigestSummaryInput(
      [row({ is_sensitive: true, changes: null })],
      "en",
      "T",
      WINDOW
    );
    expect(input).toBeNull();
  });

  test("churn is not a development and is not offered as one", () => {
    const input = buildDigestSummaryInput(
      [
        row({ entity_id: "p1", person_id: "p1", action: "insert", person_name: "Romeijn" }),
        row({ entity_id: "p1", person_id: "p1", action: "delete", person_name: "Romeijn" }),
      ],
      "en",
      "T",
      WINDOW
    );
    expect(input).toBeNull();
  });

  test("nothing to summarize is null, not an empty prompt", () => {
    expect(buildDigestSummaryInput([], "en", "T", WINDOW)).toBeNull();
  });

  test("resolved actor names reach the model the same way they reach the email", () => {
    const input = buildDigestSummaryInput(
      [row({ actor_id: "u1", actor_name: null, action: "insert" })],
      "en",
      "T",
      WINDOW,
      new Map([["u1", "julian"]])
    );
    expect(input?.changes[0].what).toBe("julian added Jan");
  });

  test("caps a very busy fortnight", () => {
    const rows = Array.from({ length: 80 }, () => row({ action: "insert" }));
    const input = buildDigestSummaryInput(rows, "en", "T", WINDOW);
    expect(input?.changes).toHaveLength(50);
    // The cap is on what is quoted, not on what is counted.
    expect(input?.totals.added).toBe(80);
  });
});

function reply(text: string, refusal = false) {
  return { provider: "anthropic", refusal, text, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
}

describe("generateDigestSummary", () => {
  const input = {
    tree: "T",
    period: { from: "2026-08-01", to: "2026-08-08" },
    totals: { added: 1, edited: 0, removed: 0 },
    changes: [{ what: "Anna added Meike", occurrences: 1, details: [] }],
  };

  beforeEach(() => {
    complete.mockReset();
  });

  test("returns the paragraphs", async () => {
    complete.mockResolvedValue(
      reply(JSON.stringify({ paragraphs: ["Meike joined the tree.", "  "] }))
    );
    expect(await generateDigestSummary(input, "en")).toEqual([
      "Meike joined the tree.",
    ]);
  });

  test("asks the model in the reader's language", async () => {
    complete.mockResolvedValue(reply(JSON.stringify({ paragraphs: ["Zo."] })));
    await generateDigestSummary(input, "nl");
    expect(complete.mock.calls[0][0].system).toContain("Nederlands");
    expect(complete.mock.calls[0][1]).toBe("digest-summary");
  });

  test("a refusal is a null, not an exception", async () => {
    complete.mockResolvedValue(reply("", true));
    expect(await generateDigestSummary(input, "en")).toBeNull();
  });

  test("an empty answer is a null", async () => {
    complete.mockResolvedValue(reply("   "));
    expect(await generateDigestSummary(input, "en")).toBeNull();
  });

  test("an unparseable answer is a null", async () => {
    complete.mockResolvedValue(reply("Sure! Here you go:"));
    expect(await generateDigestSummary(input, "en")).toBeNull();
  });

  test("a well-formed answer with nothing in it is a null", async () => {
    complete.mockResolvedValue(reply(JSON.stringify({ paragraphs: [] })));
    expect(await generateDigestSummary(input, "en")).toBeNull();
  });

  test("more than two paragraphs is not a summary", async () => {
    complete.mockResolvedValue(
      reply(JSON.stringify({ paragraphs: ["one", "two", "three"] }))
    );
    expect(await generateDigestSummary(input, "en")).toEqual(["one", "two"]);
  });
});
