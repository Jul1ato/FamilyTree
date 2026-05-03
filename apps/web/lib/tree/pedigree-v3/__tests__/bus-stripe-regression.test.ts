import { describe, test, expect } from "vitest";
import { routeEdges, routeEdgesV4Reference } from "../edge-routing";
import { SLOT } from "../types";
import { eightFamiliesOneGen } from "./fixtures";
import type { TreeIndexes } from "../../indexes";

// Section 4.1a — the regression test that proves V6 lane-staggering
// fixes the visible bug, not just an invariant.
//
// The naive "buses are at distinct y values" test is too weak — FNV-1a
// hashing 8 keys into 32 lanes will almost always return 8 distinct
// lanes purely by luck, even if claimLane is buggy. The real assertion
// must mirror the bug exactly: the visual problem in S7/S8 was two
// buses sharing a y AND overlapping in x, producing one continuous
// horizontal line. That's what V6 must prevent.
//
// We bypass placeV4 because the fixture's 8 families are mutually
// disconnected (no shared ancestors), so the focal-anchored placement
// only emits one of them. For this test we need ALL 8 simultaneously
// laid out at the same y — so we synthesize positions directly.
function placeEightFamiliesManually(indexes: TreeIndexes): Map<string, { x: number; y: number }> {
  const positions = new Map<string, { x: number; y: number }>();
  // Per-family stride deliberately less than the bus span so adjacent
  // families' buses overlap in x. With 4 kids per family and SIB_GAP
  // spacing, each family's bus spans 3 * (SLOT_W + SIB_GAP) = 810 px.
  // A familyStride of 720 → ~90 px overlap between adjacent buses, which
  // is what makes V4 reference fail and V6 staggering pass.
  const familyStride = SLOT.SLOT_W * 3;
  for (let i = 0; i < 8; i++) {
    const baseX = i * familyStride;
    positions.set(`P${i}A`, { x: baseX, y: 0 });
    positions.set(`P${i}B`, { x: baseX + SLOT.SLOT_W + SLOT.COUPLE_GAP, y: 0 });
    for (let k = 0; k < 4; k++) {
      const kidX = baseX + k * (SLOT.SLOT_W + SLOT.SIB_GAP);
      positions.set(`K${i}_${k}`, { x: kidX, y: SLOT.ROW_H });
    }
  }
  void indexes;
  return positions;
}

describe("8-family-one-gen regression — the actual S7/S8 bug condition", () => {
  test("V6 routing: no two buses share y AND overlap in x", () => {
    const fx = eightFamiliesOneGen();
    const positions = placeEightFamiliesManually(fx.indexes);
    const edges = routeEdges(fx.indexes, positions);
    const buses = edges.filter((e) => e.kind === "bus");
    expect(buses.length).toBe(8);
    for (let i = 0; i < buses.length; i++) {
      for (let j = i + 1; j < buses.length; j++) {
        const aLeft = buses[i].points[0];
        const aY = buses[i].points[1];
        const aRight = buses[i].points[2];
        const bLeft = buses[j].points[0];
        const bY = buses[j].points[1];
        const bRight = buses[j].points[2];
        if (aY === bY) {
          const xOverlap = !(aRight < bLeft || bRight < aLeft);
          expect(
            xOverlap,
            `buses ${i} and ${j} share y=${aY} AND overlap in x: [${aLeft},${aRight}] vs [${bLeft},${bRight}]`
          ).toBe(false);
        }
      }
    }
  });

  test("V4 reference (control): fails the same condition (proves the fixture reproduces the bug)", () => {
    // V4 puts every bus at midY = (parentBottom + childTop)/2 — identical
    // for all 8 families. With overlapping x ranges (kids of family i and
    // family i+1 overlap by design in placeEightFamiliesManually), at
    // least one pair must collide; otherwise the fixture isn't exercising
    // the bug and the V6 test above would pass vacuously.
    const fx = eightFamiliesOneGen();
    const positions = placeEightFamiliesManually(fx.indexes);
    const edges = routeEdgesV4Reference(fx.indexes, positions);
    const buses = edges.filter((e) => e.kind === "bus");
    expect(buses.length).toBe(8);
    let foundColliding = false;
    for (let i = 0; i < buses.length && !foundColliding; i++) {
      for (let j = i + 1; j < buses.length && !foundColliding; j++) {
        if (buses[i].points[1] === buses[j].points[1]) {
          const aLeft = buses[i].points[0];
          const aRight = buses[i].points[2];
          const bLeft = buses[j].points[0];
          const bRight = buses[j].points[2];
          if (!(aRight < bLeft || bRight < aLeft)) foundColliding = true;
        }
      }
    }
    expect(
      foundColliding,
      "V4 reference should produce at least one same-y x-overlapping bus pair"
    ).toBe(true);
  });
});
