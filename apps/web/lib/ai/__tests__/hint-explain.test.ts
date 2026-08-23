import { describe, test, expect, vi, beforeEach } from "vitest";
import type { TreePerson } from "@/lib/tree/types";
import type { TreeIndexes } from "@/lib/tree/indexes";

// Dossier discipline (same shape as the enrich route's search dossier)
// and defensive parsing of the model's answer — neither needs an API
// key to check.

const { complete } = vi.hoisted(() => ({ complete: vi.fn() }));
vi.mock("../complete", () => ({ complete }));
vi.mock("../client", () => ({ AI_MODEL_LIGHT: "test-model-light" }));

const { buildHintExplainInput, generateHintExplanations } = await import(
  "../hint-explain"
);

function person(overrides: Partial<TreePerson> = {}): TreePerson {
  return {
    id: "p1",
    name: "Jan Jansen",
    gender: "M",
    nickname: "",
    firstName: "Jan",
    middleName: "",
    surname: "Jansen",
    birth: "1880",
    birthRaw: null,
    birthPlace: "Aalten",
    death: "1950",
    deathRaw: null,
    deathPlace: null,
    alive: false,
    notes: null,
    isPlaceholder: false,
    avatarPath: null,
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function indexesOf(people: TreePerson[], relations: {
  parentsOf?: Record<string, string[]>;
  partnersOf?: Record<string, string[]>;
  childrenOf?: Record<string, string[]>;
} = {}): TreeIndexes {
  const personById = new Map(people.map((p) => [p.id, p]));
  const toMap = (r?: Record<string, string[]>) => new Map(Object.entries(r ?? {}));
  return {
    personById,
    childrenOf: toMap(relations.childrenOf),
    parentsOf: toMap(relations.parentsOf),
    partnersOf: toMap(relations.partnersOf),
    partnerMarriage: new Map(),
  };
}

const HINTS = [
  {
    id: "h1",
    score: 90,
    summary: {
      matched_name: "Jan Jansen",
      birth_year: 1880,
      eventtype: "Geboorte",
      eventplace: "Aalten",
      sourcetype: "bs geboorte",
      archive: "Gelders Archief",
    },
  },
  {
    id: "h2",
    score: 40,
    summary: {
      matched_name: "Jan Jansen",
      birth_year: 1880,
      eventtype: "Overlijden",
      eventplace: "",
      sourcetype: "bevolkingsregister",
      archive: "Gelders Archief",
    },
  },
];

describe("buildHintExplainInput", () => {
  test("deceased relatives are included, living ones are counted and never named", () => {
    const target = person();
    const father = person({ id: "f1", name: "Willem Jansen", alive: false });
    const livingMother = person({ id: "m1", name: "Living Mother", alive: true });
    const indexes = indexesOf([target, father, livingMother], {
      parentsOf: { p1: ["f1", "m1"] },
    });

    const input = buildHintExplainInput(target, indexes, HINTS, new Set(["h1"]));

    expect(input.person.parents.map((p) => p.name)).toEqual(["Willem Jansen"]);
    expect(JSON.stringify(input)).not.toContain("Living Mother");
    expect(input.person.livingRelativesOmitted).toBe(1);
  });

  test("caps relatives at 8 per relation", () => {
    const target = person();
    const children = Array.from({ length: 10 }, (_, i) =>
      person({ id: `c${i}`, name: `Child ${i}`, alive: false })
    );
    const indexes = indexesOf([target, ...children], {
      childrenOf: { p1: children.map((c) => c.id) },
    });
    const input = buildHintExplainInput(target, indexes, HINTS, new Set());
    expect(input.person.children).toHaveLength(8);
  });

  test("marks only the requested hints as explain:true, but keeps every hint as context", () => {
    const target = person();
    const indexes = indexesOf([target]);
    const input = buildHintExplainInput(target, indexes, HINTS, new Set(["h1"]));
    expect(input.candidates).toHaveLength(2);
    expect(input.candidates.find((c) => c.hintId === "h1")?.explain).toBe(true);
    expect(input.candidates.find((c) => c.hintId === "h2")?.explain).toBe(false);
  });
});

function completeReply(text: string, refusal = false) {
  return {
    provider: "anthropic",
    refusal,
    text,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  };
}

describe("generateHintExplanations", () => {
  const input = buildHintExplainInput(person(), indexesOf([person()]), HINTS, new Set(["h1"]));

  beforeEach(() => {
    complete.mockReset();
  });

  test("asks in the reader's language and uses the light model", async () => {
    complete.mockResolvedValue(
      completeReply(JSON.stringify({ explanations: [{ hintId: "h1", text: "Past goed." }] }))
    );
    await generateHintExplanations(input, "nl");
    expect(complete.mock.calls[0][0].system).toContain("Nederlands");
    expect(complete.mock.calls[0][0].model).toBe("test-model-light");
    expect(complete.mock.calls[0][1]).toBe("hint-explain");
  });

  test("returns a map of hintId to text", async () => {
    complete.mockResolvedValue(
      completeReply(
        JSON.stringify({ explanations: [{ hintId: "h1", text: "Matches on place." }] })
      )
    );
    const result = await generateHintExplanations(input, "en");
    expect(result?.get("h1")).toBe("Matches on place.");
  });

  test("drops an explanation for a hint id that wasn't requested", async () => {
    complete.mockResolvedValue(
      completeReply(
        JSON.stringify({
          explanations: [
            { hintId: "h1", text: "Requested one." },
            { hintId: "h2", text: "Not requested." },
          ],
        })
      )
    );
    const result = await generateHintExplanations(input, "en");
    expect(result?.has("h2")).toBe(false);
    expect(result?.get("h1")).toBe("Requested one.");
  });

  test("drops an empty text", async () => {
    complete.mockResolvedValue(
      completeReply(JSON.stringify({ explanations: [{ hintId: "h1", text: "   " }] }))
    );
    expect(await generateHintExplanations(input, "en")).toBeNull();
  });

  test("clamps a very long text to 600 characters", async () => {
    const long = "x".repeat(1000);
    complete.mockResolvedValue(
      completeReply(JSON.stringify({ explanations: [{ hintId: "h1", text: long }] }))
    );
    const result = await generateHintExplanations(input, "en");
    expect(result?.get("h1")).toHaveLength(600);
  });

  test("a refusal is a null, not an exception", async () => {
    complete.mockResolvedValue(completeReply("", true));
    expect(await generateHintExplanations(input, "en")).toBeNull();
  });

  test("an unparseable answer is a null", async () => {
    complete.mockResolvedValue(completeReply("not json"));
    expect(await generateHintExplanations(input, "en")).toBeNull();
  });

  test("a well-formed answer naming nothing requested is a null", async () => {
    complete.mockResolvedValue(
      completeReply(JSON.stringify({ explanations: [{ hintId: "h2", text: "Not requested." }] }))
    );
    expect(await generateHintExplanations(input, "en")).toBeNull();
  });
});
