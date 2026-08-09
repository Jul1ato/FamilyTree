import { describe, it, expect } from "vitest";
import { translate, type TranslationFn } from "@/lib/i18n/translations";
import { buildPrintDocument } from "../print-document";
import { renderPrintPdf } from "../print-pdf";
import type { PrintCard, PrintModelOk } from "../print-model";

// Not a rendering test — vitest has no way to eyeball a PDF. What this
// checks is that pdf-lib actually produces a well-formed file for both
// paper modes, with the page count the plan promised, and that a name
// outside WinAnsi (the encoding standard PDF fonts are stuck with)
// degrades instead of throwing and losing the whole document over one
// person's name.

const t: TranslationFn = (key, vars) => translate("en", key, vars);

function stubModel(opts: {
  cards: PrintCard[];
  width: number;
  height: number;
  rootId?: string;
  rootName?: string;
}): PrintModelOk {
  return {
    kind: "ok",
    cards: opts.cards,
    paths: { family: "", dashed: "", ended: "", endedLabels: [] },
    width: opts.width,
    height: opts.height,
    rootId: opts.rootId ?? opts.cards[0]?.id ?? "root",
    rootName: opts.rootName ?? "Root Person",
    partnerName: null,
    personCount: opts.cards.length,
    genSpan: 1,
  };
}

function wideRowModel(count: number, names: string[] = []): PrintModelOk {
  const cards: PrintCard[] = Array.from({ length: count }, (_, i) => ({
    id: `p${i}`,
    name: names[i] ?? `Person ${i}`,
    dates: "1900–1980",
    gender: i % 2 === 0 ? "M" : "V",
    left: 24 + i * 260 + 25,
    top: 24,
  }));
  const last = cards[cards.length - 1];
  return stubModel({
    cards,
    width: last.left + 210 + 24,
    height: 24 + 70 + 24,
    rootId: cards[0].id,
  });
}

function docFor(model: PrintModelOk, paper: "a4" | "sheet" = "a4") {
  return buildPrintDocument({
    t,
    locale: "en",
    model,
    mode: "family",
    paper,
    treeName: "Test Tree",
  });
}

describe("renderPrintPdf", () => {
  it("produces a well-formed PDF for a single sheet", async () => {
    const model = wideRowModel(1);
    const doc = docFor(model);
    expect(doc.plan.sheets).toHaveLength(1);

    const bytes = await renderPrintPdf(model, doc);
    const header = Buffer.from(bytes.slice(0, 5)).toString("latin1");
    expect(header).toBe("%PDF-");
  });

  it("has one page per chart sheet, plus a cover once there is one", async () => {
    const model = wideRowModel(25);
    const doc = docFor(model, "a4");
    expect(doc.hasCover).toBe(true);
    expect(doc.plan.sheets.length).toBeGreaterThan(1);

    const bytes = await renderPrintPdf(model, doc);
    const { PDFDocument } = await import("pdf-lib");
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBe(doc.plan.sheets.length + 1);
  });

  it("has exactly one page for one large sheet, never a cover", async () => {
    const model = wideRowModel(25);
    const doc = docFor(model, "sheet");
    expect(doc.hasCover).toBe(false);

    const bytes = await renderPrintPdf(model, doc);
    const { PDFDocument } = await import("pdf-lib");
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBe(doc.plan.sheets.length);
  });

  it("degrades names outside WinAnsi instead of throwing", async () => {
    const model = wideRowModel(2, ["Piët van der Bërg", "Иван Петров"]);
    const doc = docFor(model);
    await expect(renderPrintPdf(model, doc)).resolves.toBeInstanceOf(
      Uint8Array
    );
  });
});
