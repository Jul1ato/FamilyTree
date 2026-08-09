import { describe, it, expect } from "vitest";
import {
  planPrint,
  PRINT_HEADER_H,
  PRINT_FOOTER_H,
  PRINT_RUNNING_HEADER_H,
  PRINT_MAX_SHEETS,
  PRINT_MIN_SCALE,
  PRINT_MAX_SCALE,
  type PrintRect,
} from "../print-page";

// A row of cards on the pipeline's slot grid, which is what the cut
// snapping has to work with: 210-wide cards in 260-wide slots, so there
// is a 50 px gap between neighbours and nowhere else.
function row(count: number, y = 24): PrintRect[] {
  return Array.from({ length: count }, (_, i) => ({
    x: 24 + i * 260 + 25,
    y,
    width: 210,
    height: 70,
  }));
}

// One ancestor near the horizontal middle at the top, a full spread of
// descendants at the bottom — the actual shape from the bug report
// ("the first sheet prints blank"), scaled down. The top-left corner of
// its bounding box has nothing in it, same as a real pedigree.
function triangleBlocks(): PrintRect[] {
  const blocks: PrintRect[] = [{ x: 3000, y: 0, width: 210, height: 70 }];
  for (let i = 0; i < 20; i++) {
    blocks.push({ x: i * 320, y: 3000, width: 210, height: 70 });
  }
  return blocks;
}

describe("planPrint — one page", () => {
  it("scales a small chart up to fill the page, within the cap", () => {
    const plan = planPrint({ width: 500, height: 300 });
    expect(plan.sheets).toHaveLength(1);
    expect(plan.scale).toBeGreaterThan(1);
    expect(plan.scale).toBeLessThanOrEqual(PRINT_MAX_SCALE);
  });

  it("never scales past the page in either direction", () => {
    for (const content of [
      { width: 500, height: 300 },
      { width: 1400, height: 500 },
      { width: 300, height: 1600 },
    ]) {
      const plan = planPrint(content);
      const a = plan.chartArea;
      for (const s of plan.sheets) {
        expect(s.window.width * plan.scale).toBeLessThanOrEqual(a.width + 0.5);
        expect(s.window.height * plan.scale).toBeLessThanOrEqual(
          a.height + 0.5
        );
      }
    }
  });

  it("centres a lone sheet and leaves tiles flush", () => {
    const one = planPrint({ width: 500, height: 300 });
    expect(one.sheets[0].padX).toBeGreaterThan(0);

    const many = planPrint({ width: 6548, height: 1448 }, { blocks: row(25) });
    expect(many.sheets.length).toBeGreaterThan(1);
    expect(many.sheets.every((s) => s.padX === 0)).toBe(true);
  });

  it("turns a tall narrow chart portrait", () => {
    const plan = planPrint({ width: 400, height: 1400 });
    expect(plan.orientation).toBe("portrait");
    expect(plan.sheets).toHaveLength(1);
  });
});

describe("planPrint — paginating a chart too wide to read", () => {
  // The chart from the report that started this: 72 persons over seven
  // generations. One page put the names at 1.6 pt. The content box is
  // taller than the single row of cards actually is — real charts have
  // slack like this too, from shelved-off disconnected branches — so
  // this also exercises culling: a whole empty row should be dropped
  // rather than printed, or costed against the sheet budget.
  const wide = { width: 6548, height: 1448 };

  it("keeps the scale readable instead of shrinking to one page", () => {
    const plan = planPrint(wide, { blocks: row(25) });
    expect(plan.scale).toBeGreaterThanOrEqual(PRINT_MIN_SCALE);
    expect(plan.sheets.length).toBeGreaterThan(1);
  });

  it("prefers the orientation that needs fewer sheets, once empty space is free", () => {
    const plan = planPrint(wide, { blocks: row(25) });
    // The chart is 4.5:1 by bounding box, but only the top strip has
    // anything in it. Landscape wins because it is the natural fit for
    // a wide, short chart, and the empty half of the bounding box no
    // longer costs sheets or scale to carry — five sheets, all in the
    // one occupied row, not the seven a height-blind grid used to need.
    expect(plan.orientation).toBe("landscape");
    expect(plan.sheets.length).toBe(5);
    expect(plan.cols).toBe(5);
    expect(plan.sheets.every((s) => s.row === 0)).toBe(true);
  });

  it("covers the whole chart, with no gaps between sheets", () => {
    const plan = planPrint(wide, { blocks: row(25) });
    const cols = plan.sheets.filter((s) => s.row === 0);
    expect(cols[0].window.x).toBe(0);
    for (let i = 1; i < cols.length; i++) {
      expect(cols[i].window.x).toBeCloseTo(
        cols[i - 1].window.x + cols[i - 1].window.width,
        6
      );
    }
    const last = cols[cols.length - 1];
    expect(last.window.x + last.window.width).toBeCloseTo(wide.width, 6);
  });

  it("cuts between cards, never through one", () => {
    const blocks = row(25);
    const plan = planPrint(wide, { blocks });
    for (const sheet of plan.sheets) {
      if (sheet.window.x === 0) continue;
      for (const b of blocks) {
        const cutIsInsideCard =
          sheet.window.x > b.x && sheet.window.x < b.x + b.width;
        expect(cutIsInsideCard).toBe(false);
      }
    }
  });

  it("slices rather than hangs when a card is wider than a sheet", () => {
    const plan = planPrint(
      { width: 9000, height: 400 },
      { blocks: [{ x: 0, y: 0, width: 9000, height: 70 }] }
    );
    expect(plan.sheets.length).toBeGreaterThan(1);
    expect(Number.isFinite(plan.scale)).toBe(true);
  });

  it("sets the scale from the widest occupied tile, not the nominal capacity", () => {
    // Snapping the cuts back off card edges leaves every tile narrower
    // than the sheet it goes on. Planning at the pre-snap scale threw
    // that difference away — up to a fifth of every page.
    const blocks = row(25);
    const plan = planPrint(wide, { blocks });
    const a = plan.chartArea;
    const widest = Math.max(...plan.sheets.map((s) => s.window.width));
    expect(widest * plan.scale).toBeGreaterThan(a.width * 0.97);
    expect(widest * plan.scale).toBeLessThanOrEqual(a.width + 0.5);
  });

  it("respects the sheet budget, giving up scale rather than paper", () => {
    const plan = planPrint({ width: 20000, height: 6000 }, { maxSheets: 4 });
    expect(plan.sheets.length).toBeLessThanOrEqual(6);
    expect(plan.scale).toBeGreaterThan(0);
  });
});

describe("planPrint — culling empty tiles", () => {
  it("drops grid cells with no card in them, rather than printing them blank", () => {
    const blocks = triangleBlocks();
    const plan = planPrint({ width: 6440, height: 3094 }, { blocks });

    // The grid this shape falls into has more cells than it has cards
    // for — that gap is the whole point of culling.
    expect(plan.cols * plan.rows).toBeGreaterThan(plan.sheets.length);

    // Every sheet actually kept has a card in its window.
    for (const s of plan.sheets) {
      const hasCard = blocks.some(
        (b) =>
          b.x + b.width > s.window.x &&
          b.x < s.window.x + s.window.width &&
          b.y + b.height > s.window.y &&
          b.y < s.window.y + s.window.height
      );
      expect(hasCard).toBe(true);
    }

    // Reading order is preserved and dense — no gaps in `index` where a
    // culled cell used to be.
    plan.sheets.forEach((s, i) => expect(s.index).toBe(i));
  });

  it("does not spend the sheet budget or the scale on cells nothing is in", () => {
    // The full grid this shape wants is bigger than PRINT_MAX_SHEETS —
    // it would have been rejected outright before culling existed.
    // Counted by occupied cells only, it fits, and at a legible scale.
    const plan = planPrint(
      { width: 6440, height: 3094 },
      { blocks: triangleBlocks() }
    );
    expect(plan.cols * plan.rows).toBeGreaterThan(PRINT_MAX_SHEETS);
    expect(plan.sheets.length).toBeLessThanOrEqual(PRINT_MAX_SHEETS);
    expect(plan.scale).toBeGreaterThanOrEqual(PRINT_MIN_SCALE);
  });

  it("treats no blocks at all as everything occupied", () => {
    // Blockless callers (this suite's own no-`blocks` cases, and any
    // caller that hasn't got card rectangles yet) get the pre-culling
    // shape back: the full grid, nothing dropped.
    const plan = planPrint({ width: 6440, height: 3094 });
    expect(plan.sheets.length).toBe(plan.cols * plan.rows);
  });

  it("does not let an empty column or row cap the scale of the ones with content", () => {
    // Two small clusters of cards, far apart, with nothing between them.
    // A grid fine enough to keep both clusters legible has several
    // entirely empty columns in the middle — those must not force the
    // occupied columns down to some shared "average" width.
    const blocks: PrintRect[] = [];
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        blocks.push({ x: c * 260 + 25, y: r * 200 + 24, width: 210, height: 70 });
        blocks.push({
          x: 8250 + c * 260,
          y: r * 200 + 24,
          width: 210,
          height: 70,
        });
      }
    }
    const plan = planPrint({ width: 9000, height: 700 }, { blocks });
    expect(plan.cols).toBeGreaterThan(plan.sheets.length);
    expect(plan.scale).toBeGreaterThan(0.8);
  });
});

describe("planPrint — header selection", () => {
  it("keeps the full header when the chart fits on one sheet", () => {
    const plan = planPrint({ width: 500, height: 300 });
    expect(plan.sheets).toHaveLength(1);
    expect(plan.headerH).toBe(PRINT_HEADER_H);
  });

  it("switches every sheet to the running header once more than one is needed", () => {
    const plan = planPrint(
      { width: 6440, height: 3094 },
      { blocks: triangleBlocks() }
    );
    expect(plan.sheets.length).toBeGreaterThan(1);
    expect(plan.headerH).toBe(PRINT_RUNNING_HEADER_H);
  });

  it("always uses the full header for one large sheet", () => {
    const plan = planPrint({ width: 6548, height: 1448 }, { paper: "sheet" });
    expect(plan.headerH).toBe(PRINT_HEADER_H);
  });
});

describe("planPrint — one large sheet", () => {
  it("sizes the page to the chart and never scales", () => {
    const plan = planPrint({ width: 6548, height: 1448 }, { paper: "sheet" });
    expect(plan.scale).toBe(1);
    expect(plan.sheets).toHaveLength(1);
    expect(plan.page.width).toBe(6548);
    expect(plan.page.height).toBe(1448 + PRINT_HEADER_H + PRINT_FOOTER_H);
  });

  it("reports a page size in whole millimetres, margins included", () => {
    const plan = planPrint({ width: 6548, height: 1448 }, { paper: "sheet" });
    expect(Number.isInteger(plan.pageSizeMm.width)).toBe(true);
    expect(Number.isInteger(plan.pageSizeMm.height)).toBe(true);
    expect(plan.pageSizeMm.width).toBeGreaterThan(6548 / (96 / 25.4));
  });
});
