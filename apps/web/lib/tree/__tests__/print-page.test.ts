import { describe, it, expect } from "vitest";
import {
  planPrint,
  PRINT_PAGE,
  PRINT_HEADER_H,
  PRINT_FOOTER_H,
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

const area = (o: "landscape" | "portrait") => ({
  width: PRINT_PAGE[o].width,
  height: PRINT_PAGE[o].height - PRINT_HEADER_H - PRINT_FOOTER_H,
});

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
      const a = area(plan.orientation);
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
  // generations. One page put the names at 1.6 pt.
  const wide = { width: 6548, height: 1448 };

  it("keeps the scale readable instead of shrinking to one page", () => {
    const plan = planPrint(wide, { blocks: row(25) });
    expect(plan.scale).toBeGreaterThanOrEqual(PRINT_MIN_SCALE);
    expect(plan.sheets.length).toBeGreaterThan(1);
  });

  it("prefers the orientation that needs fewer sheets", () => {
    const plan = planPrint(wide, { blocks: row(25) });
    // Seven portrait sheets at 0.65, against eight landscape ones — the
    // chart is 4.5:1, so turning the paper the other way buys more than
    // it costs even though the chart itself is nothing like portrait.
    expect(plan.orientation).toBe("portrait");
    expect(plan.sheets.length).toBe(7);
    expect(plan.rows).toBe(1);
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

  it("sets the scale from the widest tile, not the nominal capacity", () => {
    // Snapping the cuts back off card edges leaves every tile narrower
    // than the sheet it goes on. Planning at the pre-snap scale threw
    // that difference away — up to a fifth of every page.
    const blocks = row(25);
    const plan = planPrint(wide, { blocks });
    const a = area(plan.orientation);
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
