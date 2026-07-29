import { describe, test, expect } from "vitest";
import { collectAncestors } from "../health";
import type { TreeIndexes } from "../indexes";
import type { TreePerson } from "../types";

// Minimal index builder — collectAncestors only reads personById (for
// gender) and parentsOf, so the other maps stay empty.
function makeIndexes(
  persons: Array<{ id: string; gender: "M" | "V" | "X" }>,
  parentEdges: Array<[child: string, parent: string]>
): TreeIndexes {
  const personById = new Map<string, TreePerson>();
  for (const p of persons) {
    personById.set(p.id, { id: p.id, gender: p.gender } as TreePerson);
  }
  const parentsOf = new Map<string, string[]>();
  for (const [child, parent] of parentEdges) {
    const arr = parentsOf.get(child);
    if (arr) arr.push(parent);
    else parentsOf.set(child, [parent]);
  }
  return {
    personById,
    parentsOf,
    childrenOf: new Map(),
    partnersOf: new Map(),
    partnerMarriage: new Map(),
  };
}

describe("collectAncestors", () => {
  test("simple two-generation pedigree: depth and line from parent gender", () => {
    // focal → father (M) + mother (V); father → grandpa (M) + grandma (V)
    const idx = makeIndexes(
      [
        { id: "focal", gender: "M" },
        { id: "father", gender: "M" },
        { id: "mother", gender: "V" },
        { id: "grandpa", gender: "M" },
        { id: "grandma", gender: "V" },
      ],
      [
        ["focal", "father"],
        ["focal", "mother"],
        ["father", "grandpa"],
        ["father", "grandma"],
      ]
    );
    const a = collectAncestors(idx, "focal");

    expect(a.get("focal")).toEqual({ depth: 0, lines: new Set() });
    expect(a.get("father")).toEqual({ depth: 1, lines: new Set(["paternal"]) });
    expect(a.get("mother")).toEqual({ depth: 1, lines: new Set(["maternal"]) });
    // Grandma is on the father's side: line stays paternal (seeded from
    // the depth-1 parent, not from her own gender).
    expect(a.get("grandpa")).toEqual({ depth: 2, lines: new Set(["paternal"]) });
    expect(a.get("grandma")).toEqual({ depth: 2, lines: new Set(["paternal"]) });
  });

  test("pedigree collapse: shared ancestor gets both lines and min depth", () => {
    // Shared great-grandfather reachable at depth 3 via father's side
    // and depth 2 via mother's side (generation-skewed marriage).
    const idx = makeIndexes(
      [
        { id: "focal", gender: "X" },
        { id: "father", gender: "M" },
        { id: "mother", gender: "V" },
        { id: "fgm", gender: "V" },
        { id: "shared", gender: "M" },
      ],
      [
        ["focal", "father"],
        ["focal", "mother"],
        ["father", "fgm"],
        ["fgm", "shared"], // paternal route: depth 3
        ["mother", "shared"], // maternal route: depth 2
      ]
    );
    const a = collectAncestors(idx, "focal");
    const shared = a.get("shared")!;
    expect(shared.lines).toEqual(new Set(["maternal", "paternal"]));
    expect(shared.depth).toBe(2);
  });

  test("unknown-gender parent seeds the unknown line", () => {
    const idx = makeIndexes(
      [
        { id: "focal", gender: "M" },
        { id: "parent", gender: "X" },
        { id: "grandparent", gender: "M" },
      ],
      [
        ["focal", "parent"],
        ["parent", "grandparent"],
      ]
    );
    const a = collectAncestors(idx, "focal");
    expect(a.get("parent")!.lines).toEqual(new Set(["unknown"]));
    expect(a.get("grandparent")!.lines).toEqual(new Set(["unknown"]));
  });

  test("parent missing from personById still walks (unknown line)", () => {
    const idx = makeIndexes(
      [{ id: "focal", gender: "M" }],
      [["focal", "ghost"]]
    );
    const a = collectAncestors(idx, "focal");
    expect(a.get("ghost")).toEqual({ depth: 1, lines: new Set(["unknown"]) });
  });

  test("cycle in adversarial data terminates", () => {
    // focal → a → b → a (cycle above the focal person)
    const idx = makeIndexes(
      [
        { id: "focal", gender: "M" },
        { id: "a", gender: "M" },
        { id: "b", gender: "V" },
      ],
      [
        ["focal", "a"],
        ["a", "b"],
        ["b", "a"],
      ]
    );
    const a = collectAncestors(idx, "focal");
    expect(a.get("a")!.depth).toBe(1);
    expect(a.get("b")!.depth).toBe(2);
  });

  test("focal person with no parents returns just itself", () => {
    const idx = makeIndexes([{ id: "focal", gender: "V" }], []);
    const a = collectAncestors(idx, "focal");
    expect(a.size).toBe(1);
    expect(a.get("focal")).toEqual({ depth: 0, lines: new Set() });
  });

  test(">2 parents (known data quirk) all become ancestors", () => {
    const idx = makeIndexes(
      [
        { id: "focal", gender: "M" },
        { id: "p1", gender: "M" },
        { id: "p2", gender: "V" },
        { id: "p3", gender: "V" }, // unmerged duplicate parent
      ],
      [
        ["focal", "p1"],
        ["focal", "p2"],
        ["focal", "p3"],
      ]
    );
    const a = collectAncestors(idx, "focal");
    expect(a.size).toBe(4);
    expect(a.get("p3")!.lines).toEqual(new Set(["maternal"]));
  });
});
