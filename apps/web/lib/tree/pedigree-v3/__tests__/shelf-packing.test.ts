import { test, expect } from "vitest";
import { computePedigreeLayoutV3 } from "../index";
import { SLOT } from "../types";
import {
  manyDisconnectedFamilies,
  disconnectedBranches,
  inLawFamily,
} from "./fixtures";

// Shelf packing — the pass that stops "iedereen" mode from laying every
// unreachable family out in one endless horizontal row.
//
// The strip was the original fix for completeness (everyone is on the
// canvas at all), and it works right up to the point where the canvas
// is 2.3 million pixels wide and 4,000 tall. Nothing fits that, so
// fitToScreen gave up on width and fitted height alone: a band of specks
// with the rest of the tree off both edges. Shelving wraps the strip
// into rows, which is what makes "show me everyone" something a screen
// can answer.

const layoutOf = (fx: { indexes: ReturnType<typeof Object> }, focal: string) =>
  computePedigreeLayoutV3(fx.indexes as never, {
    focusedId: focal,
    mode: "everyone",
    placement: "v5",
  });

test("wraps a 200-family strip into a fittable block", () => {
  const fx = manyDisconnectedFamilies();
  const layout = layoutOf(fx, fx.focal);

  // Completeness first: shelving must never be a reason someone is not
  // on the canvas.
  expect(layout.nodes.size).toBe(fx.personCount);

  // The point of the exercise. A single strip of 200 four-person
  // families is ~1,300 px each = ~260,000 px wide against a ~600 px
  // band; anything under a handful of screens' worth of aspect is a
  // view a window can actually fit.
  const aspect = layout.bbox.w / layout.bbox.h;
  expect(aspect).toBeGreaterThan(0.5);
  expect(aspect).toBeLessThan(6);
  expect(layout.bbox.w).toBeLessThan(60_000);

  // Rigid bodies: every family keeps its own shape wherever it landed.
  // Two parents side by side on one row, two children side by side on
  // the row below.
  for (let i = 0; i < fx.familyCount; i++) {
    const p1 = layout.nodes.get(`X${i}P1`)!;
    const p2 = layout.nodes.get(`X${i}P2`)!;
    const c1 = layout.nodes.get(`X${i}C1`)!;
    const c2 = layout.nodes.get(`X${i}C2`)!;
    expect(p1.y).toBe(p2.y);
    expect(c1.y).toBe(c2.y);
    expect(c1.y - p1.y).toBe(SLOT.ROW_H);
    expect(Math.abs(p1.x - p2.x)).toBe(SLOT.SLOT_W);
    expect(Math.abs(c1.x - c2.x)).toBe(SLOT.SLOT_W);
  }

  // Generation and row stay locked together. Packing rebases `gen` from
  // the final y, so after a shelf move the two must still agree — one
  // row down is one generation down, everywhere on the canvas. (The
  // pipeline normalizes coordinates to start at 0,0 afterwards, so the
  // invariant is a constant offset, not gen === y / ROW_H.)
  let offset: number | null = null;
  for (const n of layout.nodes.values()) {
    expect(n.y % SLOT.ROW_H).toBe(0);
    const o = n.y - n.gen * SLOT.ROW_H;
    if (offset === null) offset = o;
    else expect(o).toBe(offset);
  }

  // Shelves must not be allowed to collide — this is the assertion that
  // would catch a shelf-height or gap arithmetic error.
  expect(layout.lint.overlappingCards).toEqual([]);
  expect(layout.lint.brokenEdges).toEqual([]);
});

test("shelf placement is deterministic", () => {
  const fx = manyDisconnectedFamilies();
  const a = layoutOf(fx, fx.focal);
  const b = layoutOf(fx, fx.focal);
  const dump = (l: typeof a) =>
    [...l.nodes.entries()]
      .map(([id, n]) => `${id} ${n.x} ${n.y} ${n.gen}`)
      .sort()
      .join("\n");
  expect(dump(a)).toBe(dump(b));
});

// The counterpart guard. Shelving trades the strip's row alignment —
// an in-law block sitting at exactly the row of the person it married
// into — for a layout that fits, and that trade is only worth making
// when the strip has grown past the point of being readable. On a tree
// with a couple of blocks beside the main cone it must not fire.
test("leaves a short strip alone", () => {
  for (const [name, make] of [
    ["disconnectedBranches", disconnectedBranches],
    ["inLawFamily", inLawFamily],
  ] as const) {
    const fx = make();
    const layout = layoutOf(fx, fx.focal);
    const aspect = layout.bbox.w / layout.bbox.h;
    // Still laid out as one band: wider than tall, and no taller than
    // the couple of generations the fixture actually has.
    expect(aspect, name).toBeGreaterThan(1);
    expect(layout.bbox.h, name).toBeLessThanOrEqual(SLOT.ROW_H * 4);
  }
});
