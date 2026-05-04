import { test, expect } from "vitest";
import { assignGenerations } from "../layering";
import { classifyLineage } from "../lineage-roles";
import { placeV4 } from "../placement-v4";
import { routeEdges } from "../edge-routing";
import { SLOT } from "../types";
import { nuclearFamily, threeGenPedigree, cousins, deepPedigree } from "./fixtures";
import type { TreeIndexes } from "../../indexes";

const HALF = SLOT.SLOT_W / 2;
const STITCH = 1;

function pipeline(fx: { indexes: TreeIndexes; focal: string }) {
  const allowed = new Set(fx.indexes.personById.keys());
  const gen = assignGenerations(fx.indexes, allowed);
  const { roles } = classifyLineage(fx.indexes, fx.focal, allowed);
  const positions = placeV4(fx.indexes, allowed, gen, roles, fx.focal);
  const edges = routeEdges(fx.indexes, positions);
  return { positions, edges };
}

test("nuclear: one trunk + one bus + N drops per family group + one couple connector", () => {
  const fx = nuclearFamily();
  const { edges } = pipeline(fx);
  const trunks = edges.filter((e) => e.kind === "trunk");
  const buses = edges.filter((e) => e.kind === "bus");
  const drops = edges.filter((e) => e.kind === "drop");
  const couples = edges.filter((e) => e.kind === "couple");

  // P1+P2 → {F, S}: 1 family group → 1 trunk + 1 bus + 2 drops
  expect(trunks.length).toBe(1);
  expect(buses.length).toBe(1);
  expect(drops.length).toBe(2);
  // P1-P2 partnered with shared kids → 1 couple connector
  expect(couples.length).toBe(1);
});

test("EVERY edge endpoint stitches to a placed card on cousins fixture", () => {
  const fx = cousins();
  const { edges, positions } = pipeline(fx);

  const cardCenters = new Set<number>();
  const cardBottomsStitched = new Set<number>();
  const cardTopsStitched = new Set<number>();
  const cardLeftsStitched = new Set<number>();
  const cardRightsStitched = new Set<number>();
  for (const [, pos] of positions) {
    cardCenters.add(pos.x + HALF);
    cardBottomsStitched.add(pos.y + SLOT.CARD_H - STITCH);
    cardTopsStitched.add(pos.y + STITCH);
    cardLeftsStitched.add(pos.x + STITCH);
    cardRightsStitched.add(pos.x + SLOT.SLOT_W - STITCH);
  }

  for (const e of edges) {
    const [x1, y1, x2, y2] = e.points;
    if (e.kind === "trunk") {
      // Vertical from card-bottom-stitched DOWN to busY at the same x.
      // x1 is either a card center (single parent) or the midpoint of
      // two card centers (couple), so we don't require cardCenters.has.
      expect(x1).toBe(x2);
      expect(cardBottomsStitched.has(y1)).toBe(true);
      expect(y2).toBeGreaterThan(y1);
    } else if (e.kind === "drop") {
      // Vertical from busY DOWN to card-top-stitched at the same x.
      expect(x1).toBe(x2);
      expect(cardCenters.has(x1)).toBe(true);
      expect(cardTopsStitched.has(y2)).toBe(true);
      expect(y2).toBeGreaterThan(y1);
    } else if (e.kind === "bus") {
      // Horizontal at busY. y1 === y2.
      expect(y1).toBe(y2);
      expect(x2).toBeGreaterThanOrEqual(x1);
    } else if (e.kind === "couple") {
      expect(cardRightsStitched.has(x1)).toBe(true);
      expect(cardLeftsStitched.has(x2)).toBe(true);
    } else if (e.kind === "cross-gen" || e.kind === "partner-thin") {
      expect(cardCenters.has(x1)).toBe(true);
      expect(cardCenters.has(x2)).toBe(true);
    }
  }
});

test("3-gen: one trunk per family group, one drop per child-with-placed-parents", () => {
  const fx = threeGenPedigree();
  const { edges, positions } = pipeline(fx);
  const trunks = edges.filter((e) => e.kind === "trunk");
  const drops = edges.filter((e) => e.kind === "drop");

  // Group children by parent-set to compute expected trunk + drop count.
  const groupKey = new Map<string, string[]>();
  for (const [childId] of positions) {
    const ps = (fx.indexes.parentsOf.get(childId) ?? [])
      .filter((p) => positions.has(p))
      .slice()
      .sort();
    if (ps.length === 0) continue;
    const key = ps.join("|");
    const arr = groupKey.get(key);
    if (arr) arr.push(childId);
    else groupKey.set(key, [childId]);
  }

  // Expected: 1 trunk per group, 1 drop per child in that group.
  let expectedTrunks = 0;
  let expectedDrops = 0;
  for (const [, children] of groupKey) {
    expectedTrunks += 1;
    expectedDrops += children.length;
  }
  expect(trunks.length).toBe(expectedTrunks);
  expect(drops.length).toBe(expectedDrops);
});

test("deep: every edge has finite integer coords", () => {
  const fx = deepPedigree();
  const { edges } = pipeline(fx);
  expect(edges.length).toBeGreaterThan(0);
  for (const e of edges) {
    for (const v of e.points) {
      expect(Number.isFinite(v)).toBe(true);
      expect(Number.isInteger(v)).toBe(true);
    }
  }
});
