import { printCardColors } from "./print-options";
import {
  PDFDocument,
  StandardFonts,
  rgb,
  pushGraphicsState,
  popGraphicsState,
  moveTo,
  lineTo,
  closePath,
  clip,
  endPath,
  type PDFFont,
  type PDFPage,
} from "pdf-lib";
import { SLOT } from "./pedigree-v3";
import { PRINT_PATH_OFFSET, type PrintCard, type PrintModelOk } from "./print-model";
import type { PrintDocument } from "./print-document";
import {
  PRINT_FOOTER_H,
  PRINT_MARGIN_MM,
  PRINT_RUNNING_HEADER_H,
  type PrintPlan,
  type PrintSheetPlan,
} from "./print-page";

// The same chart the browser prints, drawn again by hand in point space
// instead of CSS pixels — so "Download PDF" needs no server, no headless
// browser, and no route for `/share` to worry about being logged into.
// It reads the exact model and plan the page already built for the
// on-screen preview; nothing here decides where a card goes; it only
// decides how to put the dot pdf-lib already knows where to put onto
// the page.
//
// Not pixel-identical to the printed HTML — standard PDF fonts stand in
// for the serif the browser used — but the geometry, the palette and the
// pagination are the same document.

const PT_PER_PX = 72 / 96;
const pxToPt = (px: number) => px * PT_PER_PX;
const mmToPt = (mm: number) => (mm * 72) / 25.4;
const PRINT_FOOTER_H_PT = pxToPt(PRINT_FOOTER_H);

interface Fonts {
  serifBold: PDFFont;
  sans: PDFFont;
  sansBold: PDFFont;
}

interface PageGeometry {
  widthPt: number;
  heightPt: number;
  marginPt: number;
  contentTopPt: number;
  contentLeftPt: number;
  contentWidthPt: number;
  contentHeightPt: number;
}

export async function renderPrintPdf(
  model: PrintModelOk,
  doc: PrintDocument
): Promise<Uint8Array> {
  const plan = doc.plan;
  const pdf = await PDFDocument.create();
  const fonts: Fonts = {
    serifBold: await pdf.embedFont(StandardFonts.TimesRomanBold),
    sans: await pdf.embedFont(StandardFonts.Helvetica),
    sansBold: await pdf.embedFont(StandardFonts.HelveticaBold),
  };
  const geo = pageGeometry(plan);

  if (doc.hasCover) {
    drawCoverPage(pdf, geo, model, doc, fonts);
  }
  for (const sheet of plan.sheets) {
    drawChartPage(pdf, geo, model, plan, doc, sheet, fonts);
  }

  return pdf.save();
}

function pageGeometry(plan: PrintPlan): PageGeometry {
  const marginPt = mmToPt(PRINT_MARGIN_MM);
  const contentWidthPt = pxToPt(plan.page.width);
  const contentHeightPt = pxToPt(plan.page.height);
  const widthPt = contentWidthPt + 2 * marginPt;
  const heightPt = contentHeightPt + 2 * marginPt;
  return {
    widthPt,
    heightPt,
    marginPt,
    contentTopPt: heightPt - marginPt,
    contentLeftPt: marginPt,
    contentWidthPt,
    contentHeightPt,
  };
}

function hex(h: string) {
  const n = parseInt(h.slice(1), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

// The WinAnsi (cp1252) codepoints above U+00FF that standard PDF fonts
// can still set directly — smart quotes, dashes, the ellipsis. Without
// this an en dash in a lifespan ("1902–1978") would be treated the same
// as a character truly outside the encoding, and stripped.
const WIN_ANSI_EXTRA = new Set([
  0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030,
  0x0160, 0x2039, 0x0152, 0x017d, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022,
  0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x017e, 0x0178,
]);

function encodable(code: number): boolean {
  return code <= 0xff || WIN_ANSI_EXTRA.has(code);
}

// Latin diacritics (é, ë, ü, ñ …) sit in WinAnsi's Latin-1 range and pass
// through untouched. Anything further out — Cyrillic, CJK, a diacritic
// combination Latin-1 never had — falls back to its bare base letter, or
// to "?" once there is no base letter left to fall back to. One person
// with an unencodable name must not fail the whole PDF.
function sanitizeWinAnsi(s: string): string {
  let out = "";
  for (const ch of s) {
    const code = ch.codePointAt(0) ?? 0;
    if (encodable(code)) {
      out += ch;
      continue;
    }
    const base = ch.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
    const baseCode = base.codePointAt(0) ?? 0;
    out += base && encodable(baseCode) ? base : "?";
  }
  return out;
}

function truncateToWidth(
  font: PDFFont,
  text: string,
  size: number,
  maxWidth: number
): string {
  if (font.widthOfTextAtSize(text, size) <= maxWidth) return text;
  const ellipsis = "…";
  let out = text;
  while (out.length > 0 && font.widthOfTextAtSize(out + ellipsis, size) > maxWidth) {
    out = out.slice(0, -1);
  }
  return out.length > 0 ? out + ellipsis : ellipsis;
}

// Greedy word wrap, then collapsed to `maxLines` with the overflow
// folded into the last line and truncated — the PDF equivalent of the
// CSS `-webkit-line-clamp: 2` the printed cards use.
function wrapLines(
  font: PDFFont,
  text: string,
  size: number,
  maxWidth: number,
  maxLines: number
): string[] {
  if (!text) return [];
  const words = text.split(/\s+/).filter(Boolean);
  const allLines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (current && font.widthOfTextAtSize(candidate, size) > maxWidth) {
      allLines.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current) allLines.push(current);

  if (allLines.length <= maxLines) return allLines;

  const kept = allLines.slice(0, maxLines);
  const rest = allLines.slice(maxLines).join(" ");
  kept[maxLines - 1] = truncateToWidth(
    font,
    `${kept[maxLines - 1]} ${rest}`,
    size,
    maxWidth
  );
  return kept;
}

function drawRule(page: PDFPage, x: number, y: number, width: number): void {
  page.drawLine({
    start: { x, y },
    end: { x: x + width, y },
    thickness: 0.75,
    color: hex("#e7e5e4"),
  });
}

function clipRect(
  page: PDFPage,
  x: number,
  y: number,
  width: number,
  height: number
): void {
  page.pushOperators(
    pushGraphicsState(),
    moveTo(x, y),
    lineTo(x + width, y),
    lineTo(x + width, y + height),
    lineTo(x, y + height),
    closePath(),
    clip(),
    endPath()
  );
}

function unclip(page: PDFPage): void {
  page.pushOperators(popGraphicsState());
}

function drawFullHeader(
  page: PDFPage,
  geo: PageGeometry,
  title: string,
  meta: string,
  headerHPt: number,
  fonts: Fonts
): void {
  const top = geo.contentTopPt;
  const bottom = top - headerHPt;
  const titleSize = 19;
  const lines = wrapLines(
    fonts.serifBold,
    sanitizeWinAnsi(title),
    titleSize,
    geo.contentWidthPt,
    2
  );
  let ty = top - titleSize;
  for (const line of lines) {
    page.drawText(line, {
      x: geo.contentLeftPt,
      y: ty,
      size: titleSize,
      font: fonts.serifBold,
      color: hex("#1c1917"),
    });
    ty -= titleSize * 1.18;
  }
  const metaSize = 7.5;
  page.drawText(sanitizeWinAnsi(meta), {
    x: geo.contentLeftPt,
    y: Math.max(bottom + 4, ty - 6),
    size: metaSize,
    font: fonts.sans,
    color: hex("#a8a29e"),
  });
  drawRule(page, geo.contentLeftPt, bottom, geo.contentWidthPt);
}

function drawRunningHeader(
  page: PDFPage,
  geo: PageGeometry,
  plan: PrintPlan,
  title: string,
  headerHPt: number,
  sheetIndex: number,
  fonts: Fonts
): void {
  const top = geo.contentTopPt;
  const bottom = top - headerHPt;
  const grid = gridSize(plan);
  const gap = geo.contentWidthPt - grid.width - 12;
  const titleSize = 7.5;
  const truncated = truncateToWidth(
    fonts.sansBold,
    sanitizeWinAnsi(title.toUpperCase()),
    titleSize,
    Math.max(20, gap)
  );
  page.drawText(truncated, {
    x: geo.contentLeftPt,
    y: bottom + (headerHPt - titleSize) / 2,
    size: titleSize,
    font: fonts.sansBold,
    color: hex("#a8a29e"),
  });
  drawGridMap(
    page,
    plan,
    {
      x: geo.contentLeftPt + geo.contentWidthPt - grid.width,
      top: bottom + (headerHPt + grid.height) / 2,
    },
    sheetIndex
  );
  drawRule(page, geo.contentLeftPt, bottom, geo.contentWidthPt);
}

function drawFooter(
  page: PDFPage,
  geo: PageGeometry,
  left: string,
  right: string,
  topY: number,
  heightPt: number,
  fonts: Fonts
): void {
  drawRule(page, geo.contentLeftPt, topY, geo.contentWidthPt);
  const size = 6.5;
  const baseline = topY - heightPt * 0.65;
  page.drawText(sanitizeWinAnsi(left), {
    x: geo.contentLeftPt,
    y: baseline,
    size,
    font: fonts.sans,
    color: hex("#b8b2ab"),
  });
  if (right) {
    const text = sanitizeWinAnsi(right);
    const rw = fonts.sans.widthOfTextAtSize(text, size);
    page.drawText(text, {
      x: geo.contentLeftPt + geo.contentWidthPt - rw,
      y: baseline,
      size,
      font: fonts.sans,
      color: hex("#b8b2ab"),
    });
  }
}

function gridSize(plan: PrintPlan): { width: number; height: number } {
  const cols = plan.xCuts.length - 1;
  const rows = plan.yCuts.length - 1;
  const cell = 5;
  const gap = 1;
  return {
    width: cols * cell + (cols - 1) * gap,
    height: rows * cell + (rows - 1) * gap,
  };
}

// The small "you are here" grid in a chart sheet's running header — the
// cell layout, not the chart, the way the on-screen SheetMap's "grid"
// mode draws it.
function drawGridMap(
  page: PDFPage,
  plan: PrintPlan,
  origin: { x: number; top: number },
  highlightIndex: number
): void {
  const cols = plan.xCuts.length - 1;
  const rows = plan.yCuts.length - 1;
  const cell = 5;
  const gap = 1;
  const sheetAt = new Map<number, number>();
  for (const s of plan.sheets) sheetAt.set(s.row * cols + s.col, s.index);

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const idx = sheetAt.get(row * cols + col);
      const occupied = idx !== undefined;
      const isCurrent = idx === highlightIndex;
      const x = origin.x + col * (cell + gap);
      const yTop = origin.top - row * (cell + gap);
      page.drawRectangle({
        x,
        y: yTop - cell,
        width: cell,
        height: cell,
        color: isCurrent
          ? hex("#44403c")
          : occupied
            ? hex("#d6d1ca")
            : hex("#f0eeea"),
      });
    }
  }
}

// The full assembly map on the cover sheet: every card as a smudge, the
// sheet grid over it, and a number in each cell that will actually be
// printed.
function drawFullMap(
  page: PDFPage,
  model: PrintModelOk,
  plan: PrintPlan,
  box: { x: number; top: number; width: number },
  fonts: Fonts
): void {
  const cols = plan.xCuts.length - 1;
  const rows = plan.yCuts.length - 1;
  const scale = box.width / model.width;
  const sheetAt = new Map<number, number>();
  for (const s of plan.sheets) sheetAt.set(s.row * cols + s.col, s.index);

  for (const c of model.cards) {
    page.drawRectangle({
      x: box.x + c.left * scale,
      y: box.top - c.top * scale - Math.max(0.5, SLOT.CARD_H * scale),
      width: Math.max(0.5, SLOT.CARD_W * scale),
      height: Math.max(0.5, SLOT.CARD_H * scale),
      color: hex("#d6d1ca"),
    });
  }

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const idx = sheetAt.get(row * cols + col);
      const occupied = idx !== undefined;
      const x = box.x + plan.xCuts[col] * scale;
      const yTop = box.top - plan.yCuts[row] * scale;
      const w = (plan.xCuts[col + 1] - plan.xCuts[col]) * scale;
      const h = (plan.yCuts[row + 1] - plan.yCuts[row]) * scale;
      page.drawRectangle({
        x,
        y: yTop - h,
        width: w,
        height: h,
        borderColor: hex("#a8a29e"),
        borderWidth: 0.4,
        color: occupied ? undefined : hex("#f0eeea"),
      });
      if (occupied) {
        const label = String((idx as number) + 1);
        const size = Math.max(5, Math.min(w, h) * 0.32);
        const tw = fonts.serifBold.widthOfTextAtSize(label, size);
        page.drawText(label, {
          x: x + w / 2 - tw / 2,
          y: yTop - h / 2 - size * 0.32,
          size,
          font: fonts.serifBold,
          color: hex("#57534e"),
        });
      }
    }
  }
}

function drawCoverPage(
  pdf: PDFDocument,
  geo: PageGeometry,
  model: PrintModelOk,
  doc: PrintDocument,
  fonts: Fonts
): void {
  const page = pdf.addPage([geo.widthPt, geo.heightPt]);
  const top = geo.contentTopPt;

  const titleSize = 26;
  const titleLines = wrapLines(
    fonts.serifBold,
    sanitizeWinAnsi(doc.title),
    titleSize,
    geo.contentWidthPt,
    2
  );
  let ty = top - titleSize;
  for (const line of titleLines) {
    page.drawText(line, {
      x: geo.contentLeftPt,
      y: ty,
      size: titleSize,
      font: fonts.serifBold,
      color: hex("#1c1917"),
    });
    ty -= titleSize * 1.18;
  }
  const metaSize = 8;
  ty -= 8;
  page.drawText(sanitizeWinAnsi(doc.meta), {
    x: geo.contentLeftPt,
    y: ty,
    size: metaSize,
    font: fonts.sans,
    color: hex("#a8a29e"),
  });
  ty -= 6;
  drawRule(page, geo.contentLeftPt, ty, geo.contentWidthPt);

  ty -= 26;
  const hintSize = 9.5;
  const hintLines = wrapLines(
    fonts.sans,
    sanitizeWinAnsi(doc.coverHint),
    hintSize,
    Math.min(geo.contentWidthPt, 420),
    4
  );
  for (const line of hintLines) {
    page.drawText(line, {
      x: geo.contentLeftPt,
      y: ty,
      size: hintSize,
      font: fonts.sans,
      color: hex("#78716c"),
    });
    ty -= hintSize * 1.4;
  }

  ty -= 20;
  const mapWidth = Math.min(geo.contentWidthPt, 380);
  drawFullMap(page, model, doc.plan, { x: geo.contentLeftPt, top: ty, width: mapWidth }, fonts);

  const footBottomY = geo.marginPt;
  drawFooter(
    page,
    geo,
    doc.footLeft,
    doc.coverLabel,
    footBottomY + PRINT_FOOTER_H_PT,
    PRINT_FOOTER_H_PT,
    fonts
  );
}

function drawChartPage(
  pdf: PDFDocument,
  geo: PageGeometry,
  model: PrintModelOk,
  plan: PrintPlan,
  doc: PrintDocument,
  sheet: PrintSheetPlan,
  fonts: Fonts
): void {
  const page = pdf.addPage([geo.widthPt, geo.heightPt]);
  const headerHPt = pxToPt(plan.headerH);
  const chartHPt = pxToPt(plan.chartArea.height);

  if (plan.headerH === PRINT_RUNNING_HEADER_H) {
    drawRunningHeader(page, geo, plan, doc.title, headerHPt, sheet.index, fonts);
  } else {
    drawFullHeader(page, geo, doc.title, doc.meta, headerHPt, fonts);
  }

  const chartTopY = geo.contentTopPt - headerHPt;
  const chartBottomY = chartTopY - chartHPt;
  clipRect(page, geo.contentLeftPt, chartBottomY, geo.contentWidthPt, chartHPt);
  drawChartWindow(page, geo, model, plan, sheet, chartTopY, fonts);
  unclip(page);

  drawFooter(
    page,
    geo,
    doc.footLeft,
    doc.sheetLabels[sheet.index] ?? "",
    chartBottomY,
    PRINT_FOOTER_H_PT,
    fonts
  );
}

// Everything on one sheet's window onto the chart: the edges (drawn from
// the full, unwindowed path strings and left to the clip region to trim,
// exactly like the HTML version relies on `overflow: hidden` rather than
// filtering geometry per sheet) and the cards that fall inside it.
function drawChartWindow(
  page: PDFPage,
  geo: PageGeometry,
  model: PrintModelOk,
  plan: PrintPlan,
  sheet: PrintSheetPlan,
  chartTopAbs: number,
  fonts: Fonts
): void {
  const { scale } = plan;
  const win = sheet.window;
  const canvasInnerLeftAbs = geo.contentLeftPt + pxToPt(sheet.padX);
  const canvasInnerTopAbs = chartTopAbs - pxToPt(sheet.padY);
  const u = (v: number) => pxToPt(scale * v);
  const toCard = (px: number, py: number) => ({
    x: canvasInnerLeftAbs + u(px - win.x),
    y: canvasInnerTopAbs - u(py - win.y),
  });
  // Edge paths and their labels are in raw, unshifted layout coordinates
  // — the same PRINT_PATH_OFFSET translate the on-screen <g> applies. See
  // print-model.ts for why cards and paths don't share an origin.
  const toRaw = (px: number, py: number) => ({
    x: canvasInnerLeftAbs + u(px - win.x + PRINT_PATH_OFFSET),
    y: canvasInnerTopAbs - u(py - win.y + PRINT_PATH_OFFSET),
  });
  const anchor = toRaw(0, 0);
  const scaleParam = u(1);

  if (model.paths.family) {
    page.drawSvgPath(model.paths.family, {
      x: anchor.x,
      y: anchor.y,
      scale: scaleParam,
      borderColor: hex("#b6b0a9"),
      borderWidth: Math.max(0.3, u(1.4)),
    });
  }
  if (model.paths.dashed) {
    page.drawSvgPath(model.paths.dashed, {
      x: anchor.x,
      y: anchor.y,
      scale: scaleParam,
      borderColor: hex("#c9c4bd"),
      borderWidth: Math.max(0.3, u(1.2)),
      borderDashArray: [u(5), u(4)],
    });
  }
  if (model.paths.ended) {
    page.drawSvgPath(model.paths.ended, {
      x: anchor.x,
      y: anchor.y,
      scale: scaleParam,
      borderColor: hex("#c9c4bd"),
      borderWidth: Math.max(0.3, u(1.2)),
      borderDashArray: [u(2), u(3)],
    });
  }
  for (const l of model.paths.endedLabels) {
    const text = sanitizeWinAnsi(l.year ?? "×");
    const size = Math.max(3, u(9.5));
    const p = toRaw(l.x, l.y - 4);
    const w = fonts.sans.widthOfTextAtSize(text, size);
    page.drawText(text, {
      x: p.x - w / 2,
      y: p.y,
      size,
      font: fonts.sans,
      color: hex("#a8a29e"),
    });
  }

  const cards = model.cards.filter(
    (c) =>
      c.left + SLOT.CARD_W > win.x &&
      c.left < win.x + win.width &&
      c.top + SLOT.CARD_H > win.y &&
      c.top < win.y + win.height
  );
  for (const c of cards) {
    drawCard(page, model, c, toCard, u, fonts);
  }
}

function drawCard(
  page: PDFPage,
  model: PrintModelOk,
  c: PrintCard,
  toCard: (px: number, py: number) => { x: number; y: number },
  u: (v: number) => number,
  fonts: Fonts
): void {
  const width = u(SLOT.CARD_W);
  const height = u(SLOT.CARD_H);
  const topLeft = toCard(c.left, c.top);
  const yBottom = topLeft.y - height;
  const isRoot = c.id === model.rootId;
  const colors = printCardColors(model.style, c.gender, isRoot);

  page.drawRectangle({
    x: topLeft.x,
    y: yBottom,
    width,
    height,
    color: hex(colors.background),
    borderColor: hex(colors.border),
    borderWidth: Math.max(0.25, u(1)),
  });

  const accentColor =
    hex(colors.accent);
  page.drawRectangle({
    x: topLeft.x,
    y: yBottom,
    width: Math.max(0.5, u(3)),
    height,
    color: accentColor,
  });

  const name = sanitizeWinAnsi(c.name);
  const nameSize = Math.max(4, u(13));
  const padLeft = u(8);
  const padTop = u(9);
  const maxTextWidth = Math.max(1, width - padLeft - u(9));
  const nameLines = wrapLines(fonts.serifBold, name, nameSize, maxTextWidth, 2);
  let ty = topLeft.y - padTop - nameSize * 0.85;
  for (const line of nameLines) {
    page.drawText(line, {
      x: topLeft.x + padLeft,
      y: ty,
      size: nameSize,
      font: fonts.serifBold,
      color: hex("#1c1917"),
    });
    ty -= nameSize * 1.22;
  }
  if (c.dates) {
    const yearsSize = Math.max(3.5, u(9.5));
    page.drawText(sanitizeWinAnsi(c.dates), {
      x: topLeft.x + padLeft,
      y: ty - u(1),
      size: yearsSize,
      font: fonts.sans,
      color: hex("#8f8880"),
    });
  }
}
