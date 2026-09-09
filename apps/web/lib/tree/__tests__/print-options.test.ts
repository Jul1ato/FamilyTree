import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { scopePrintPayload } from "../print-options";
import { buildIndexes } from "../indexes";
import { buildPrintModel } from "../print-model";
import { buildPrintDocument } from "../print-document";
import { renderPrintPdf } from "../print-pdf";
import { planPrint } from "../print-page";
import { translate } from "@/lib/i18n/translations";
import { threeGenPedigree } from "../pedigree-v3/__tests__/fixtures";
import type { TreePayload } from "../types";

const fx = threeGenPedigree();
const payload: TreePayload = {
  persons: [...fx.indexes.personById.values()].map(p => ({ ...p, birth: "1900", death: "1980" })),
  relations: [...fx.indexes.parentsOf].flatMap(([child, parents]) => parents.map(parent => [child, parent, 3, null, null, null, null, null] as TreePayload["relations"][number])),
};

describe("print customization", () => {
  it("limits ancestors by depth and removes relations outside the selection", () => {
    const scoped = scopePrintPayload(payload, fx.focal, "ancestors", 1, 1);
    expect(new Set(scoped.persons.map(p => p.id))).toEqual(new Set([fx.focal, ...fx.indexes.parentsOf.get(fx.focal)!]));
    expect(scoped.relations.every(r => scoped.persons.some(p => p.id === r[0]) && scoped.persons.some(p => p.id === r[1]))).toBe(true);
    expect(scopePrintPayload(payload, fx.focal, "ancestors", 99, 1).persons.length).toBeGreaterThan(scoped.persons.length);
  });
  it("does not include ancestors in a descendant-only chart", () => {
    expect(scopePrintPayload(payload, fx.focal, "descendants", 99, 99).persons.map(p => p.id)).toEqual([fx.focal]);
  });
  it("handles cyclic ancestry without duplicate people", () => {
    const cyclic = { ...payload, relations: [...payload.relations, [fx.indexes.parentsOf.get(fx.focal)![0], fx.focal, 3, null, null, null, null, null] as TreePayload["relations"][number]] };
    const scoped = scopePrintPayload(cyclic, fx.focal, "ancestors", 99, 99);
    expect(new Set(scoped.persons.map(p => p.id)).size).toBe(scoped.persons.length);
  });
  it.each(["a4", "a3", "letter"] as const)("honors portrait and landscape for %s without clipping", paper => {
    for (const orientation of ["portrait", "landscape"] as const) {
      const plan = planPrint({ width: 2400, height: 1400 }, { paper, orientation });
      expect(plan.orientation).toBe(orientation);
      expect(plan.pageSizeMm.width > plan.pageSizeMm.height).toBe(orientation === "landscape");
      for (const sheet of plan.sheets) {
        expect(sheet.window.width * plan.scale).toBeLessThanOrEqual(plan.chartArea.width + 0.01);
        expect(sheet.window.height * plan.scale).toBeLessThanOrEqual(plan.chartArea.height + 0.01);
      }
    }
  });
  it("names-only and custom title survive through the PDF plan", async () => {
    const model = buildPrintModel(buildIndexes(payload), { focusedId: fx.focal, mode: "everyone", facts: "names", style: "sepia" });
    if (model.kind !== "ok") throw new Error("Missing chart");
    expect(model.cards.every(c => c.dates === "")).toBe(true);
    const doc = buildPrintDocument({ model, locale: "en", t: (k, v) => translate("en", k, v), mode: "family", paper: "letter", orientation: "portrait", title: "Our family", treeName: "Test" });
    expect(doc.title).toBe("Our family");
    expect(doc.fileName).toBe("Our-family.pdf");
    const pdf = await PDFDocument.load(await renderPrintPdf(model, doc));
    expect(pdf.getPageCount()).toBe(doc.plan.sheets.length + Number(doc.hasCover));
    expect(pdf.getPage(0).getWidth()).toBeCloseTo(612, 0);
    expect(pdf.getPage(0).getHeight()).toBeCloseTo(792, 0);
  });
});
