// Vitest tests for the lineage-role classifier.

import { test, expect } from "vitest";
import { classifyLineage } from "../lineage-roles";

const assert = {
  equal: (a: unknown, b: unknown, msg?: string) => expect(a, msg).toBe(b),
  notEqual: (a: unknown, b: unknown, msg?: string) => expect(a, msg).not.toBe(b),
  ok: (v: unknown, msg?: string) => expect(v, msg).toBeTruthy(),
};
import {
  nuclearFamily,
  threeGenPedigree,
  cousins,
  deepPedigree,
  cycle,
} from "./fixtures";

function allowedAll(indexes: { personById: Map<string, unknown> }): Set<string> {
  return new Set(indexes.personById.keys());
}

test("nuclear: focal + 2 parents + sibling", () => {
  const { indexes, focal } = nuclearFamily();
  const { roles } = classifyLineage(indexes, focal, allowedAll(indexes));

  assert.equal(roles.get("F")?.kind, "focal");
  assert.equal(roles.get("P1")?.kind, "ancestor");
  assert.equal(roles.get("P2")?.kind, "ancestor");
  // Sibling should be classified as ancestor-sibling (sibling of focal's
  // parents' children — no, wait: F's sibling is a child of F's parents.
  // The classifier walks ancestor's children and tags non-main-line
  // children as ancestor-sibling. So sibling S becomes ancestor-sibling
  // at depth 0 (same gen as focal).
  const sRole = roles.get("S");
  assert.equal(sRole?.kind, "ancestor-sibling");
  if (sRole?.kind === "ancestor-sibling") {
    assert.equal(sRole.depth, 0); // same gen as focal
  }
});

test("3-gen: focal + 2 parents + 4 grandparents, all classified correctly", () => {
  const { indexes, focal } = threeGenPedigree();
  const { roles } = classifyLineage(indexes, focal, allowedAll(indexes));

  assert.equal(roles.get("F")?.kind, "focal");
  for (const id of ["Dad", "Mom"]) {
    const r = roles.get(id);
    assert.equal(r?.kind, "ancestor", `${id} should be ancestor`);
    if (r?.kind === "ancestor") assert.equal(r.depth, 1);
  }
  for (const id of ["GP1", "GP2", "GM1", "GM2"]) {
    const r = roles.get(id);
    assert.equal(r?.kind, "ancestor", `${id} should be ancestor`);
    if (r?.kind === "ancestor") assert.equal(r.depth, 2);
  }
  // Sides: Dad-side ancestors get one side, Mom-side the other.
  const dadSide = (roles.get("Dad") as { side: string }).side;
  const momSide = (roles.get("Mom") as { side: string }).side;
  assert.notEqual(dadSide, momSide);
  for (const id of ["GP1", "GP2"]) {
    assert.equal((roles.get(id) as { side: string }).side, dadSide);
  }
  for (const id of ["GM1", "GM2"]) {
    assert.equal((roles.get(id) as { side: string }).side, momSide);
  }
});

test("cousins: ancestor-siblings at parent gen, cousins at focal gen", () => {
  const { indexes, focal } = cousins();
  const { roles } = classifyLineage(indexes, focal, allowedAll(indexes));

  // PUncle is sibling of Dad (depth 1 ancestor). PUncle.depth should
  // equal Dad's depth = 1 (same gen above focal). My classifier uses
  // siblingDepth = ancestorDepth - 1 where ancestorDepth comes from
  // the GRANDPARENT we branched off (GP1, depth 2). So
  // PUncle.depth = 2 - 1 = 1. ✓
  const pUncle = roles.get("PUncle");
  assert.equal(pUncle?.kind, "ancestor-sibling");
  if (pUncle?.kind === "ancestor-sibling") {
    assert.equal(pUncle.depth, 1, "PUncle should be at gen 1 (above focal)");
  }

  // Cousins: children of PUncle. One gen below PUncle = same gen as
  // focal. Depth 0.
  for (const id of ["PCousin1", "PCousin2"]) {
    const r = roles.get(id);
    assert.equal(r?.kind, "cousin", `${id} should be cousin`);
    if (r?.kind === "cousin") {
      assert.equal(r.depth, 0, `${id} should be depth 0 (same gen as focal)`);
      // via is one of the grandparents (whichever was iterated first
      // by Map insertion order — GP1 or GP2)
      assert.ok(["GP1", "GP2"].includes(r.via), `${id}.via should be a grandparent`);
    }
  }
});

test("deep: both lineages classified symmetrically (no Polish-side missing)", () => {
  const { indexes, focal } = deepPedigree();
  const { roles } = classifyLineage(indexes, focal, allowedAll(indexes));

  // All gen-0 great-great-grandparents tagged as ancestors at depth 4
  for (const id of ["LL1", "LL2", "LL3", "LL4", "RR1", "RR2", "RR3", "RR4"]) {
    const r = roles.get(id);
    assert.equal(r?.kind, "ancestor", `${id} should be ancestor`);
    if (r?.kind === "ancestor") assert.equal(r.depth, 4);
  }
  // Left side and right side correctly distinguished
  const leftSide = (roles.get("LG1") as { side: string }).side;
  const rightSide = (roles.get("RG1") as { side: string }).side;
  assert.notEqual(leftSide, rightSide);
  for (const id of ["LL1", "LL2", "LP1", "LP2", "LG1", "LG2"]) {
    assert.equal(
      (roles.get(id) as { side: string }).side,
      leftSide,
      `${id} should be on left side`
    );
  }
  for (const id of ["RR1", "RR2", "RP1", "RP2", "RG1", "RG2"]) {
    assert.equal(
      (roles.get(id) as { side: string }).side,
      rightSide,
      `${id} should be on right side`
    );
  }
});

test("cycle: classifier terminates and produces valid roles", () => {
  const { indexes, focal } = cycle();
  const { roles } = classifyLineage(indexes, focal, allowedAll(indexes));
  assert.equal(roles.get("A")?.kind, "focal");
  // B is both parent and child of A — first classification wins.
  // Specifically, ancestor walk runs first → B tagged as ancestor.
  const b = roles.get("B");
  assert.ok(b, "B should be classified");
});
