import { describe, it, expect } from "vitest";
import {
  dateBounds,
  ageBounds,
  computeReport,
  computeSnapshot,
  selectScope,
  visiblePayload,
} from "../engine";
import { publicMetric, querySchema, relationKey, topics } from "../types";
import type { TreePerson, TreePayload, TreeRelation } from "@/lib/tree/types";
export function person(id: string, over: Partial<TreePerson> = {}): TreePerson {
  return {
    id,
    name: id,
    firstName: "Jan",
    surname: "de Groot",
    middleName: "",
    nickname: "",
    gender: "X",
    birth: null,
    birthRaw: null,
    death: null,
    deathRaw: null,
    birthPlace: null,
    deathPlace: null,
    alive: null,
    notes: null,
    isPlaceholder: false,
    avatarPath: null,
    updatedAt: "",
    ...over,
  };
}
export const relation = (
  a: string,
  b: string,
  kind: 1 | 3 = 3,
): TreeRelation => [a, b, kind, null, null, null, null, null];
const payload: TreePayload = {
  persons: [
    person("a", { birth: "1900", death: "1980", gender: "M" }),
    person("b", { birth: "1905-03-02", death: "1990-03-02", gender: "V" }),
    person("c", { birth: "1930-02-28", alive: true }),
    person("hidden", { hidden: true, birth: "1000" }),
    person("placeholder", { isPlaceholder: true }),
  ],
  relations: [
    relation("c", "a"),
    relation("c", "a"),
    relation("c", "b"),
    ["a", "b", 1, "1928", null, "1950", null, "married"],
    relation("a", "hidden", 1),
    relation("a", "placeholder"),
  ],
};
const events = [
  {
    id: "e1",
    personId: null,
    relationKey: relationKey("a", "b"),
    date: "1950",
  },
  { id: "e2", personId: "a", relationKey: relationKey("a", "b"), date: "1950" },
  {
    id: "hidden-event",
    personId: "hidden",
    relationKey: relationKey("a", "b"),
    date: "1900",
  },
];
const report = () =>
  computeReport(payload, events, { direction: "all" }, "2026-09-09");
const metric = (id: string) => report().metrics.find((m) => m.id === id)!;
describe("strict dates", () => {
  it("rejects impossible calendar dates and qualifiers", () => {
    for (const s of [
      "1900-02-29",
      "2023-02-30",
      "2024-13-01",
      "0000",
      "ca. 1900",
      "BEF 1900",
      "1234567",
    ])
      expect(dateBounds(s), s).toBeNull();
    expect(dateBounds("2000-02-29")).not.toBeNull();
    expect(dateBounds("29-02-2000")).not.toBeNull();
  });
  it("retains precision and accounts for birthdays", () => {
    expect(ageBounds("1900", "1980")).toEqual([79, 80]);
    expect(ageBounds("1900-09-10", "1980-09-09")).toEqual([79, 79]);
    expect(ageBounds("1900", "1900")).toEqual([0, 0]);
    expect(ageBounds("1980", "1900")).toBeNull();
  });
});
describe("family metrics", () => {
  it("covers all eight topics and reconciles coverage", () => {
    expect(new Set(report().metrics.map((m) => m.topic))).toEqual(
      new Set(topics),
    );
    for (const m of report().metrics) {
      expect(m.included + m.missing + m.excluded).toBe(m.denominator);
      expect(m.buckets.reduce((n, b) => n + b.value, 0)).toBe(m.included);
      expect(m.method.length).toBeGreaterThan(10);
    }
  });
  it("excludes hidden people and placeholders without inventing status", () => {
    expect(report().people).toBe(3);
    expect(report().placeholders).toBe(1);
    expect(metric("status").buckets).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: "unknown", value: 2 }),
        expect.objectContaining({ key: "living", value: 1 }),
      ]),
    );
    expect(JSON.stringify(report())).not.toContain("hidden");
  });
  it("deduplicates unions, parent edges and divorce events", () => {
    expect(metric("partnership").included).toBe(1);
    expect(metric("divorces").included).toBe(1);
    expect(metric("childCount").buckets.find((b) => b.key === "1")?.value).toBe(
      2,
    );
    expect(metric("endings").buckets[0].key).toBe("ended");
  });
  it("preserves bounded lifespans and counts spouses separately", () => {
    expect(metric("lifespan").buckets.map((b) => b.key)).toContain("79–80");
    expect(metric("lifespan").missing).toBe(1);
    expect(metric("marriageAge").included).toBe(2);
    expect(metric("duration").buckets[0].key).toBe("21–22");
  });
  it("does not confuse an ended partnership with a divorce", () => {
    expect(
      computeReport(
        payload,
        [],
        { direction: "all" },
        "2026-09-09",
      ).metrics.find((m) => m.id === "divorces")?.included,
    ).toBe(0);
  });
  it("normalizes places without assuming migration", () => {
    const p = {
      persons: [
        person("a", { birthPlace: "  AALTEN ", deathPlace: "Aalten" }),
        person("b", { birthPlace: "aalten" }),
      ],
      relations: [],
    };
    const m = computeReport(p, [], { direction: "all" }, "2026-01-01").metrics;
    expect(m.find((m) => m.id === "birthPlace")?.buckets[0].value).toBe(2);
    expect(m.find((m) => m.id === "placeChange")?.buckets[0].key).toBe("same");
  });
  it("does not expose person IDs in public chart data", () => {
    expect(publicMetric(metric("gender")).buckets[0]).not.toHaveProperty(
      "personIds",
    );
  });
  it("handles empty and single-person trees", () => {
    expect(
      computeReport(
        { persons: [], relations: [] },
        [],
        { direction: "all" },
        "2026-01-01",
      ).people,
    ).toBe(0);
    expect(
      computeReport(
        { persons: [person("a")], relations: [] },
        [],
        { direction: "all" },
        "2026-01-01",
      ).metrics.find((m) => m.id === "childCount")?.buckets[0].key,
    ).toBe("0");
  });
  it("counts repeated unions separately", () => {
    const p = {
      persons: [person("a"), person("b"), person("c")],
      relations: [relation("a", "b", 1), relation("a", "c", 1)],
    };
    expect(
      computeReport(p, [], { direction: "all" }, "2026-01-01")
        .metrics.find((m) => m.id === "unionCount")
        ?.buckets.find((b) => b.key === "2")?.value,
    ).toBe(1);
  });
});
describe("disputed event dates", () => {
  it("keeps divorce counts but excludes conflicting timing", () => {
    const result = computeReport(
      payload,
      [
        ...events,
        {
          id: "conflict",
          personId: "a",
          relationKey: relationKey("a", "b"),
          date: "1960",
        },
      ],
      { direction: "all" },
      "2026-01-01",
    );
    expect(result.metrics.find((m) => m.id === "divorces")?.included).toBe(1);
    expect(result.metrics.find((m) => m.id === "divorceDecade")?.missing).toBe(
      1,
    );
  });
});
describe("branches", () => {
  it("uses shortest generations and terminates cycles", () => {
    const p = {
      persons: [person("a"), person("b"), person("c")],
      relations: [
        relation("a", "b"),
        relation("b", "c"),
        relation("a", "c"),
        relation("c", "a"),
      ],
    };
    expect(
      [
        ...selectScope(p, {
          direction: "ancestors",
          personId: "a",
          generation: 1,
        }),
      ].sort(),
    ).toEqual(["b", "c"]);
    expect(selectScope(p, { direction: "ancestors", personId: "a" }).size).toBe(
      3,
    );
  });
  it("filters birth periods and exposes overlapping membership", () => {
    const s = computeSnapshot(
      payload,
      events,
      {
        topic: "overview",
        scope: { direction: "ancestors", personId: "c" },
        compare: { direction: "all", from: 1900, to: 1905 },
      },
      "2026-01-01",
    );
    expect(s.overlap).toBe(2);
    expect(s.comparison?.people).toBe(2);
  });
  it("rejects hidden roots and invalid filters", () => {
    expect(() =>
      selectScope(visiblePayload(payload), {
        direction: "ancestors",
        personId: "hidden",
      }),
    ).toThrow();
    expect(
      querySchema.safeParse({ scope: { direction: "ancestors" } }).success,
    ).toBe(false);
    expect(
      querySchema.safeParse({
        scope: { direction: "all", from: 2000, to: 1900 },
      }).success,
    ).toBe(false);
  });
  it("computes 13,000 people without per-person database work", () => {
    const persons = Array.from({ length: 13000 }, (_, i) =>
      person(String(i), { birth: "1900", death: "1980" }),
    );
    const relations = persons
      .slice(1)
      .map((p, i) => relation(p.id, String(Math.floor(i / 2))));
    const start = performance.now();
    const r = computeReport(
      { persons, relations },
      [],
      { direction: "all" },
      "2026-01-01",
    );
    expect(r.people).toBe(13000);
    expect(performance.now() - start).toBeLessThan(5000);
  });
});
