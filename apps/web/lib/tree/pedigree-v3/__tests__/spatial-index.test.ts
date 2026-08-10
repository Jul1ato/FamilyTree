import { test, expect } from "vitest";
import { buildGridIndex, queryGrid } from "../spatial-index";

// Regression for the undersized-grid bug: `gridCols` used to size for
// `bboxW + slotPad * 2`, but a card's actual right edge reaches `bboxW +
// slotPad + cardW` (bboxW is the RIGHTMOST card's left edge, per
// index.ts's `bbox.w = maxX - minX`). With cardW > slotPad — true for
// every real card, 210 vs 25 — that undersizes the grid by up to
// `cardW - slotPad` px, which can put the rightmost card's cell one
// column past what the grid allocated. `buildGridIndex` clamps the
// insert into the last real column, but `queryGrid` bails out via its
// `c1 < c0` early return whenever the query rect's OWN left edge is
// past `cols * cellSize` — so a viewport panned to the sliver just
// right of the last card would find nothing there, even on screen.
test("a card at the bbox's right edge is found by a query rect over it", () => {
  const cellSize = 512;
  const slotPad = 25;
  const cardW = 210;
  const cardH = 70;
  // bboxW = 460 puts the old gridCols at ceil((460+50)/512) = 1 (cols
  // 0..0 only), while the card's real right edge (460+25+210=695)
  // needs a second column: ceil((460+235)/512) = 2.
  const bboxW = 460;
  const bboxH = 0;
  const nodes = new Map([["only", { x: bboxW, y: 0 }]]);
  const grid = buildGridIndex(nodes, cardW, cardH, slotPad, bboxW, bboxH, cellSize);

  expect(grid.cols).toBeGreaterThan(1);

  // A viewport rect entirely past the OLD (undersized) grid width but
  // still over the card's actual span [485, 695].
  const found = [...queryGrid(grid, 520, -100, 690, 100)];
  expect(found).toContain("only");
});

test("a query rect entirely past every card returns nothing", () => {
  const grid = buildGridIndex(
    new Map([["only", { x: 460, y: 0 }]]),
    210,
    70,
    25,
    460,
    0,
  );
  const found = [...queryGrid(grid, 5000, -100, 5100, 100)];
  expect(found).toEqual([]);
});
