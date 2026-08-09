// Fitting a chart onto paper.
//
// The thing this exists to prevent: a family chart is roughly four times
// wider than it is tall, and A4 is one and a half. Scaling such a chart
// to the width of a page leaves two thirds of the page empty AND prints
// the names at under two points — small enough that the sheet is not a
// document, it is a picture of one. Shrinking to fit is the wrong answer
// to "this does not fit"; the right answer is more paper, at a size a
// person can read.
//
// So: pick the orientation and the number of sheets that get the chart
// legible with the fewest pages, and cut between cards rather than
// through them. Everything here is arithmetic on rectangles — no React,
// no DOM — because the alternative is checking page geometry by printing
// things and holding them up to the light.

export type PrintOrientation = "landscape" | "portrait";

/** "a4" paginates onto ordinary paper; "sheet" is one page the size of
 *  the chart — a wall chart, or the PDF you attach to an email. */
export type PrintPaper = "a4" | "sheet";

export interface PrintBox {
  width: number;
  height: number;
}

export interface PrintRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PrintSheetPlan {
  /** 0-based, in reading order: left to right, then down. */
  index: number;
  col: number;
  row: number;
  /** The window of the chart this sheet shows, in chart coordinates. */
  window: PrintRect;
  /** Scaled px to inset the window by, so a lone sheet is centred. */
  padX: number;
  padY: number;
}

export interface PrintPlan {
  paper: PrintPaper;
  orientation: PrintOrientation;
  scale: number;
  cols: number;
  rows: number;
  sheets: PrintSheetPlan[];
  /** The printable box of one page, inside the paper margin. */
  page: PrintBox;
  /** What is left of it for the chart, after the title and footer bands. */
  chartArea: PrintBox;
  /** The CSS `@page { size: … }` value, in whole millimetres. */
  pageSizeMm: { width: number; height: number };
}

const PX_PER_MM = 96 / 25.4;

// A4, and the margin a domestic printer can actually reach. Floor and
// ceil rather than round: every rounding here should make the usable box
// smaller, never larger, or the last millimetre of the chart falls off
// the edge of the paper.
const A4_LONG_MM = 297;
const A4_SHORT_MM = 210;
export const PRINT_MARGIN_MM = 10;

const A4_LONG = Math.floor(A4_LONG_MM * PX_PER_MM);
const A4_SHORT = Math.floor(A4_SHORT_MM * PX_PER_MM);
const MARGIN = Math.ceil(PRINT_MARGIN_MM * PX_PER_MM);

export const PRINT_PAGE: Record<PrintOrientation, PrintBox> = {
  landscape: { width: A4_LONG - 2 * MARGIN, height: A4_SHORT - 2 * MARGIN },
  portrait: { width: A4_SHORT - 2 * MARGIN, height: A4_LONG - 2 * MARGIN },
};

// The title block and the footer rule are part of every sheet, so the
// chart never gets the whole page. They live here rather than only in
// CSS because the pagination has to know about them — a chart planned
// against the full page height would be cut off by exactly this much.
export const PRINT_HEADER_H = 76;
export const PRINT_FOOTER_H = 30;

// A name is set at 13px, scaled. Below about 0.62 that is under six
// points, which is where a chart stops being something you can hand to a
// seventy-year-old and survives only as a PDF you can zoom.
export const PRINT_MIN_SCALE = 0.62;
// Above this a three-person chart becomes a poster of itself.
export const PRINT_MAX_SCALE = 1.6;
// Past a dozen sheets "print it larger" has stopped being useful and the
// honest advice is to narrow the view.
export const PRINT_MAX_SHEETS = 12;

export interface PlanPrintOpts {
  paper?: PrintPaper;
  /** Card rectangles, in chart coordinates — cuts avoid slicing these. */
  blocks?: readonly PrintRect[];
  minScale?: number;
  maxScale?: number;
  maxSheets?: number;
}

export function planPrint(
  content: PrintBox,
  opts: PlanPrintOpts = {}
): PrintPlan {
  const paper = opts.paper ?? "a4";
  if (paper === "sheet") return singleSheetPlan(content);

  const minScale = opts.minScale ?? PRINT_MIN_SCALE;
  const maxScale = opts.maxScale ?? PRINT_MAX_SCALE;
  const maxSheets = opts.maxSheets ?? PRINT_MAX_SHEETS;
  const blocks = opts.blocks ?? [];
  const xGaps = mergeSpans(blocks.map((b) => [b.x, b.x + b.width]));
  const yGaps = mergeSpans(blocks.map((b) => [b.y, b.y + b.height]));

  const best = chooseLayout(content, {
    minScale,
    maxScale,
    maxSheets,
    xGaps,
    yGaps,
  });
  const { orientation, scale, xCuts, yCuts } = best;
  const area = chartArea(orientation);

  const cols = xCuts.length - 1;
  const rows = yCuts.length - 1;
  const sheets: PrintSheetPlan[] = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const w = xCuts[col + 1] - xCuts[col];
      const h = yCuts[row + 1] - yCuts[row];
      sheets.push({
        index: sheets.length,
        col,
        row,
        window: { x: xCuts[col], y: yCuts[row], width: w, height: h },
        // Centre only when the chart is one sheet wide (or tall). Across
        // several sheets the pieces have to butt together, and a centred
        // tile is one that no longer lines up with its neighbour.
        padX: cols === 1 ? Math.max(0, (area.width - w * scale) / 2) : 0,
        padY: rows === 1 ? Math.max(0, (area.height - h * scale) / 2) : 0,
      });
    }
  }

  return {
    paper,
    orientation,
    scale,
    cols,
    rows,
    sheets,
    page: PRINT_PAGE[orientation],
    chartArea: area,
    pageSizeMm:
      orientation === "landscape"
        ? { width: A4_LONG_MM, height: A4_SHORT_MM }
        : { width: A4_SHORT_MM, height: A4_LONG_MM },
  };
}

function chartArea(orientation: PrintOrientation): PrintBox {
  const page = PRINT_PAGE[orientation];
  return {
    width: page.width,
    height: page.height - PRINT_HEADER_H - PRINT_FOOTER_H,
  };
}

interface Candidate {
  orientation: PrintOrientation;
  scale: number;
  xCuts: number[];
  yCuts: number[];
  sheets: number;
}

// Fewest sheets, then the largest scale that fits in them.
//
// Fewest-first rather than largest-scale-first because the two disagree
// often and in one direction: a chart that needs six sheets at 0.65 will
// happily take ten at 0.80, and nobody has ever wanted four more pages
// for a point and a half of type. The legibility floor keeps that
// honest — a candidate below it is not "worse", it is unreadable, so it
// is dropped rather than ranked. Someone who does want it bigger than
// this asks for one large sheet, which is a better answer than eight
// small ones anyway.
//
// Each candidate is measured by actually cutting it up, not by dividing
// width by page width. Snapping a cut back to the gap before a card
// costs up to a card's width, and five of those add up to a whole extra
// column: a grid that divides neatly on paper does not always survive
// contact with the cards.
function chooseLayout(
  content: PrintBox,
  opts: {
    minScale: number;
    maxScale: number;
    maxSheets: number;
    xGaps: Array<[number, number]>;
    yGaps: Array<[number, number]>;
  }
): Candidate {
  // The largest scale achievable at each sheet count, across both
  // orientations — the only thing either ranking rule needs.
  const bySheets = new Map<number, Candidate>();
  let widest: Candidate | null = null;

  for (const orientation of ["landscape", "portrait"] as const) {
    const area = chartArea(orientation);
    for (const scale of candidateScales(content, area, opts)) {
      const xCuts = cutAxis(content.width, area.width / scale, opts.xGaps);
      const yCuts = cutAxis(content.height, area.height / scale, opts.yGaps);
      const sheets = (xCuts.length - 1) * (yCuts.length - 1);
      if (sheets > opts.maxSheets) continue;
      // The scale that produced this partition is a lower bound, not the
      // answer. Snapping the cuts back off card edges left every tile
      // narrower than the sheet it goes on — sometimes a fifth narrower,
      // which is a fifth of every page thrown away. The partition itself
      // is what has to fit, so the real scale is set by the widest tile.
      const tight = tighten(xCuts, yCuts, area, opts.maxScale);
      const cand: Candidate = {
        orientation,
        scale: tight,
        xCuts,
        yCuts,
        sheets,
      };
      if (!widest || tight > widest.scale) widest = cand;
      if (tight < opts.minScale) continue;
      const held = bySheets.get(sheets);
      if (!held || tight > held.scale) bySheets.set(sheets, cand);
    }
  }

  const counts = [...bySheets.keys()].sort((a, b) => a - b);
  // Nothing legible inside the sheet budget: take the largest scale on
  // offer and let the page say how many sheets that is. `widest` is
  // always set — the one-page fit is among the candidates, and it always
  // costs exactly one sheet.
  if (counts.length === 0) return widest ?? oneSheet(content);

  return bySheets.get(counts[0]) as Candidate;
}

// The scales worth trying: the ones where a whole number of pages covers
// the chart exactly. Anything between two of those is strictly worse —
// same page count, smaller type.
function candidateScales(
  content: PrintBox,
  area: PrintBox,
  opts: { maxScale: number; maxSheets: number }
): number[] {
  const out = new Set<number>();
  for (let cols = 1; cols <= opts.maxSheets; cols++) {
    for (let rows = 1; cols * rows <= opts.maxSheets; rows++) {
      const scale = Math.min(
        opts.maxScale,
        (cols * area.width) / content.width,
        (rows * area.height) / content.height
      );
      if (!(scale > 0) || !Number.isFinite(scale)) continue;
      // The exact fit, and a few percent under it. An exact fit leaves
      // no slack at all, so the first cut snapped back to a card
      // boundary spills into another whole column; giving up three
      // percent of the type often gets that column back.
      for (const relax of RELAX) out.add(scale * relax);
    }
  }
  // Descending, so the first candidate at a given sheet count is also
  // the largest one, and the tie-break above rarely has to fire.
  return [...out].sort((a, b) => b - a);
}

// An exact grid fit, and a ladder of small reductions under it. Without
// the ladder the only scales on offer are the ones where pages divide
// the chart exactly, and those leave zero slack for cut snapping — so
// the search jumps from "three sheets, impossible" straight to "two
// sheets, much smaller type".
const RELAX = [1, 0.97, 0.94, 0.91, 0.88, 0.85, 0.82, 0.79];

/** The largest scale at which every tile of this partition still fits. */
function tighten(
  xCuts: number[],
  yCuts: number[],
  area: PrintBox,
  maxScale: number
): number {
  let w = 0;
  let h = 0;
  for (let i = 1; i < xCuts.length; i++)
    w = Math.max(w, xCuts[i] - xCuts[i - 1]);
  for (let i = 1; i < yCuts.length; i++)
    h = Math.max(h, yCuts[i] - yCuts[i - 1]);
  if (!(w > 0) || !(h > 0)) return maxScale;
  return Math.min(maxScale, area.width / w, area.height / h);
}

function oneSheet(content: PrintBox): Candidate {
  return {
    orientation: "landscape",
    scale: 1,
    xCuts: [0, content.width],
    yCuts: [0, content.height],
    sheets: 1,
  };
}

// One page, exactly the size of the chart. Rounded up to whole
// millimetres because that is the unit `@page { size: … }` takes, and a
// fractional millimetre rounds the wrong way about half the time.
function singleSheetPlan(content: PrintBox): PrintPlan {
  const page = {
    width: Math.ceil(content.width),
    height: Math.ceil(content.height) + PRINT_HEADER_H + PRINT_FOOTER_H,
  };
  return {
    paper: "sheet",
    orientation: page.width >= page.height ? "landscape" : "portrait",
    scale: 1,
    cols: 1,
    rows: 1,
    sheets: [
      {
        index: 0,
        col: 0,
        row: 0,
        window: { x: 0, y: 0, width: content.width, height: content.height },
        padX: 0,
        padY: 0,
      },
    ],
    page,
    chartArea: { width: content.width, height: content.height },
    pageSizeMm: {
      width: Math.ceil((page.width + 2 * MARGIN) / PX_PER_MM),
      height: Math.ceil((page.height + 2 * MARGIN) / PX_PER_MM),
    },
  };
}

// Card extents along one axis, merged into disjoint ranges sorted by
// start — so "is this cut inside a card, and where does that card
// begin?" is one binary search rather than a scan over every card, on
// every candidate layout.
function mergeSpans(spans: Array<[number, number]>): Array<[number, number]> {
  if (spans.length === 0) return [];
  const sorted = [...spans].sort((a, b) => a[0] - b[0]);
  const out: Array<[number, number]> = [[sorted[0][0], sorted[0][1]]];
  for (let i = 1; i < sorted.length; i++) {
    const last = out[out.length - 1];
    if (sorted[i][0] <= last[1]) {
      if (sorted[i][1] > last[1]) last[1] = sorted[i][1];
    } else {
      out.push([sorted[i][0], sorted[i][1]]);
    }
  }
  return out;
}

// Cut points along one axis: 0, then every `capacity` units, each nudged
// back to the last position that isn't inside a card.
//
// Backwards, never forwards: a cut moved forward would overflow the
// sheet it belongs to, where one moved back only wastes a strip of
// white. A cut that cannot advance at all is taken as it fell — a card
// wider than a whole sheet has to be sliced, and hanging is not the
// better outcome.
function cutAxis(
  total: number,
  capacity: number,
  gaps: Array<[number, number]>
): number[] {
  if (!(capacity > 0)) return [0, total];
  const cuts = [0];
  let at = 0;
  let guard = 0;
  while (at + capacity < total && guard++ < 4096) {
    const ideal = at + capacity;
    const snapped = snapBack(ideal, gaps);
    cuts.push(snapped > at ? snapped : ideal);
    at = cuts[cuts.length - 1];
  }
  cuts.push(total);
  return cuts;
}

function snapBack(pos: number, gaps: Array<[number, number]>): number {
  // The last range that starts before `pos`. The ranges are disjoint, so
  // if that one doesn't contain `pos`, none does.
  let lo = 0;
  let hi = gaps.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (gaps[mid][0] < pos) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (found < 0) return pos;
  const [start, end] = gaps[found];
  return pos < end ? start : pos;
}
