import { test, expect } from "vitest";
import { assignGenerations } from "../layering";
import { classifyLineage } from "../lineage-roles";
import { placeV4 } from "../placement-v4";
import { routeEdges } from "../edge-routing";
import { SLOT } from "../types";
import {
  nuclearFamily,
  threeGenPedigree,
  cousins,
  deepPedigree,
} from "./fixtures";
import type { TreeIndexes } from "../../indexes";

const STITCH = 1;

function pipeline(fx: { indexes: TreeIndexes; focal: string }) {
  const allowed = new Set(fx.indexes.personById.keys());
  const gen = assignGenerations(fx.indexes, allowed);
  const { roles } = classifyLineage(fx.indexes, fx.focal, allowed);
  const positions = placeV4(fx.indexes, allowed, gen, roles, fx.focal);
  const edges = routeEdges(fx.indexes, positions);
  return { positions, edges };
}

// Deliberately NOT drawn from FIXTURE_REGISTRY (__tests__/fixtures.ts).
// This file exercises `placeV4`, which is frozen legacy — it must not
// gain coverage as a side effect of someone adding a V5 fixture to the
// registry, because a new fixture failing here would say nothing about
// the change that introduced it. Hand-written on purpose; same for
// layout-lint.test.ts.
const FIXTURES = [
  { name: "nuclear", build: nuclearFamily },
  { name: "3-gen", build: threeGenPedigree },
  { name: "cousins", build: cousins },
  { name: "deep", build: deepPedigree },
];

for (const { name, build } of FIXTURES) {
  test(`${name}: every position is integer (no sub-pixel float coords)`, () => {
    const { positions } = pipeline(build());
    for (const [id, pos] of positions) {
      expect(Number.isInteger(pos.x), `${id}.x = ${pos.x} should be integer`).toBe(true);
      expect(Number.isInteger(pos.y), `${id}.y = ${pos.y} should be integer`).toBe(true);
    }
  });

  test(`${name}: every edge coordinate is integer`, () => {
    const { edges } = pipeline(build());
    for (const e of edges) {
      for (let i = 0; i < e.points.length; i++) {
        expect(
          Number.isInteger(e.points[i]),
          `${e.kind} edge points[${i}] = ${e.points[i]} not integer`
        ).toBe(true);
      }
    }
  });

  test(`${name}: every trunk starts at card-bottom-stitched and every drop ends at card-top-stitched`, () => {
    const { positions, edges } = pipeline(build());
    const stitchedTops = new Set<number>();
    const stitchedBottoms = new Set<number>();
    for (const [, pos] of positions) {
      stitchedTops.add(pos.y + STITCH);
      stitchedBottoms.add(pos.y + SLOT.CARD_H - STITCH);
    }
    for (const e of edges) {
      if (e.kind === "trunk") {
        expect(
          stitchedBottoms.has(e.points[1]),
          `trunk start y=${e.points[1]} doesn't match any (cardBottom - ${STITCH})`
        ).toBe(true);
      } else if (e.kind === "drop") {
        expect(
          stitchedTops.has(e.points[3]),
          `drop end y=${e.points[3]} doesn't match any (cardTop + ${STITCH})`
        ).toBe(true);
      }
    }
  });

  test(`${name}: no two same-row cards are within (SLOT_W - 1) of each other`, () => {
    const { positions } = pipeline(build());
    const byY = new Map<number, number[]>();
    for (const [, pos] of positions) {
      const arr = byY.get(pos.y);
      if (arr) arr.push(pos.x);
      else byY.set(pos.y, [pos.x]);
    }
    for (const [y, xs] of byY) {
      xs.sort((a, b) => a - b);
      for (let i = 1; i < xs.length; i++) {
        expect(
          xs[i] - xs[i - 1],
          `cards in row y=${y} too close: ${xs[i - 1]} → ${xs[i]} (delta ${xs[i] - xs[i - 1]} < ${SLOT.SLOT_W})`
        ).toBeGreaterThanOrEqual(SLOT.SLOT_W);
      }
    }
  });
}
