import { test, expect } from "vitest";
import { assignGenerations } from "../layering";
import { computeWidths } from "../widths";
import { classifyLineage } from "../lineage-roles";
import { placeAncestors } from "../placement-ancestors";
import { placeDescendants } from "../placement-descendants";
import { placeCousins } from "../placement-cousins";
import { SLOT } from "../types";
import { cousins, threeGenPedigree, nuclearFamily } from "./fixtures";
import type { TreeIndexes } from "../../indexes";

const HALF = SLOT.SLOT_W / 2;

function fullPipeline(fx: { indexes: TreeIndexes; focal: string }) {
  const allowed = new Set(fx.indexes.personById.keys());
  const gen = assignGenerations(fx.indexes, allowed);
  const widths = computeWidths(fx.indexes, allowed);
  const { roles } = classifyLineage(fx.indexes, fx.focal, allowed);
  const positions = placeAncestors(fx.indexes, allowed, gen, widths, fx.focal);
  placeDescendants(fx.indexes, allowed, gen, widths, positions, fx.focal);
  placeCousins(fx.indexes, allowed, gen, widths, positions, roles);
  return { positions, gen, roles };
}

test("cousins fixture: every uncle/aunt and cousin is placed", () => {
  const fx = cousins();
  const { positions } = fullPipeline(fx);

  for (const id of [
    "F",
    "Dad",
    "Mom",
    "GP1",
    "GP2",
    "GM1",
    "GM2",
    "PUncle",
    "MAunt",
    "PCousin1",
    "PCousin2",
    "MCousin1",
    "MCousin2",
  ]) {
    expect(positions.has(id), `${id} should be placed`).toBe(true);
  }
});

test("cousins: PUncle is at parent generation (same y as Dad), cousins at focal generation", () => {
  const fx = cousins();
  const { positions } = fullPipeline(fx);

  const dadY = positions.get("Dad")!.y;
  const mAuntY = positions.get("MAunt")!.y;
  const pUncleY = positions.get("PUncle")!.y;
  expect(pUncleY).toBe(dadY);
  expect(mAuntY).toBe(dadY);

  const focalY = positions.get("F")!.y;
  for (const id of ["PCousin1", "PCousin2", "MCousin1", "MCousin2"]) {
    expect(positions.get(id)!.y).toBe(focalY);
  }
});

test("cousins: no card overlaps in any generation", () => {
  const fx = cousins();
  const { positions } = fullPipeline(fx);

  const byGen = new Map<number, number[]>();
  for (const [, pos] of positions) {
    const arr = byGen.get(pos.y);
    if (arr) arr.push(pos.x);
    else byGen.set(pos.y, [pos.x]);
  }
  for (const [y, xs] of byGen) {
    xs.sort((a, b) => a - b);
    for (let i = 1; i < xs.length; i++) {
      expect(
        xs[i] - xs[i - 1],
        `cards at y=${y} overlap: ${xs[i - 1]} vs ${xs[i]}`
      ).toBeGreaterThanOrEqual(SLOT.SLOT_W);
    }
  }
});

test("cousins: PUncle is on the same horizontal half as Dad (paternal side)", () => {
  const fx = cousins();
  const { positions } = fullPipeline(fx);
  const dadCenter = positions.get("Dad")!.x + HALF;
  const pUncleCenter = positions.get("PUncle")!.x + HALF;
  // PUncle should be near (within a few card-widths of) Dad, since
  // they're siblings under GP1+GP2.
  // They could be left or right of Dad — just check they're closer to
  // Dad than to Mom.
  const momCenter = positions.get("Mom")!.x + HALF;
  expect(Math.abs(pUncleCenter - dadCenter)).toBeLessThan(
    Math.abs(pUncleCenter - momCenter)
  );
});

test("nuclear: focal's sibling (S) placed at focal's gen, no overlap", () => {
  const fx = nuclearFamily();
  const { positions } = fullPipeline(fx);
  expect(positions.has("S")).toBe(true);
  expect(positions.get("S")!.y).toBe(positions.get("F")!.y);
  // No overlap with focal
  expect(Math.abs(positions.get("S")!.x - positions.get("F")!.x)).toBeGreaterThanOrEqual(
    SLOT.SLOT_W
  );
});

test("3-gen no cousins fixture: no extras get placed", () => {
  const fx = threeGenPedigree();
  const { positions } = fullPipeline(fx);
  // Only the 7 ancestors+focal expected
  expect(positions.size).toBe(7);
});
