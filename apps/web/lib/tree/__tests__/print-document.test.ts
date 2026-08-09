import { describe, it, expect } from "vitest";
import { translate, type TranslationFn } from "@/lib/i18n/translations";
import { buildPrintDocument } from "../print-document";
import type { PrintCard, PrintModelOk } from "../print-model";

// What the document layer adds on top of a plan: the cover sheet flag
// and its strings, the safe-to-download filename, and the sheet count
// that tells the reader whether a cover sheet is coming. None of this
// touches the layout — a stub model with hand-placed cards is enough to
// drive it, and keeps these tests independent of the pedigree engine.

const t: TranslationFn = (key, vars) => translate("en", key, vars);

function stubModel(opts: {
  cards: PrintCard[];
  width: number;
  height: number;
  rootId?: string;
  rootName?: string;
  partnerName?: string | null;
}): PrintModelOk {
  return {
    kind: "ok",
    cards: opts.cards,
    paths: { family: "", dashed: "", ended: "", endedLabels: [] },
    width: opts.width,
    height: opts.height,
    rootId: opts.rootId ?? opts.cards[0]?.id ?? "root",
    rootName: opts.rootName ?? "Root Person",
    partnerName: opts.partnerName ?? null,
    personCount: opts.cards.length,
    genSpan: 1,
  };
}

// A single row wide enough to force several sheets — the same shape
// print-page.test.ts uses to exercise pagination, borrowed here to drive
// the document layer's response to a multi-sheet plan.
function wideRowModel(count: number): PrintModelOk {
  const cards: PrintCard[] = Array.from({ length: count }, (_, i) => ({
    id: `p${i}`,
    name: `Person ${i}`,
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

function tinyModel(rootName: string): PrintModelOk {
  return stubModel({
    cards: [
      { id: "a", name: rootName, dates: "1950–", gender: "M", left: 24, top: 24 },
    ],
    width: 24 + 210 + 24,
    height: 24 + 70 + 24,
    rootId: "a",
    rootName,
  });
}

describe("buildPrintDocument — cover sheet", () => {
  it("has no cover when the chart fits on one sheet", () => {
    const doc = buildPrintDocument({
      t,
      locale: "en",
      model: tinyModel("Alex Smith"),
      mode: "family",
      paper: "a4",
      treeName: "Test Tree",
    });
    expect(doc.hasCover).toBe(false);
    expect(doc.plan.sheets).toHaveLength(1);
    expect(doc.sheetSummary).toBe(t("printOnePage"));
  });

  it("gets a cover once the chart needs more than one sheet", () => {
    const doc = buildPrintDocument({
      t,
      locale: "en",
      model: wideRowModel(25),
      mode: "family",
      paper: "a4",
      treeName: "Test Tree",
    });
    expect(doc.hasCover).toBe(true);
    expect(doc.plan.sheets.length).toBeGreaterThan(1);
    expect(doc.sheetSummary).toBe(
      t("printSheetCountCover", { count: doc.plan.sheets.length })
    );
    expect(doc.coverLabel).toBe(t("printCoverLabel"));
    expect(doc.coverHint).toBe(
      t("printCoverHint", { count: doc.plan.sheets.length })
    );
  });

  it("never adds a cover to one large sheet", () => {
    const doc = buildPrintDocument({
      t,
      locale: "en",
      model: wideRowModel(25),
      mode: "family",
      paper: "sheet",
      treeName: "Test Tree",
    });
    expect(doc.hasCover).toBe(false);
  });
});

describe("buildPrintDocument — sheet labels", () => {
  it("renumbers over the culled sheets, not the grid", () => {
    const doc = buildPrintDocument({
      t,
      locale: "en",
      model: wideRowModel(25),
      mode: "family",
      paper: "a4",
      treeName: "Test Tree",
    });
    const total = doc.plan.sheets.length;
    doc.plan.sheets.forEach((s, i) => {
      expect(doc.sheetLabels[i]).toBe(t("printSheetOf", { n: i + 1, total }));
    });
  });
});

describe("buildPrintDocument — fileName", () => {
  it("strips diacritics and collapses punctuation to dashes", () => {
    const doc = buildPrintDocument({
      t,
      locale: "en",
      model: tinyModel("Piët van der Bërg"),
      mode: "family",
      paper: "a4",
      treeName: "Test Tree",
    });
    // title = "Family of Piët van der Bërg"
    expect(doc.fileName).toBe("Family-of-Piet-van-der-Berg.pdf");
  });

  it("falls back to a stable name when nothing alphanumeric survives", () => {
    const doc = buildPrintDocument({
      t,
      locale: "en",
      model: tinyModel("你好"),
      mode: "family",
      paper: "a4",
      treeName: "Test Tree",
    });
    expect(doc.fileName).toBe("Family-of.pdf");
  });
});
