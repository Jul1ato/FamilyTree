import type { Locale, TranslationFn } from "@/lib/i18n/translations";
import { chartBlocks, type PrintModelOk } from "./print-model";
import { planPrint, type PrintPaper, type PrintPlan } from "./print-page";

// Everything a printed chart needs besides the chart itself: which pages
// it goes on, what the heading says, and what runs along the bottom.
//
// It lives here, and not in either page, because there are two of them —
// the owner's print page and the public share page — and a heading or a
// page plan that differed between the two would mean the link Opa sends
// his cousins is not the sheet he printed.

export interface PrintDocument {
  plan: PrintPlan;
  title: string;
  /** The small-caps line under the title. */
  meta: string;
  /** Left of the footer rule. */
  footLeft: string;
  /** Right of it, per sheet — empty when there is only one. */
  sheetLabels: string[];
  /** What pressing Print will produce: "One page", "3 sheets". */
  sheetSummary: string;
}

export function isPrintPaper(v: string | undefined | null): v is PrintPaper {
  return v === "a4" || v === "sheet";
}

// The heading a reader who has never seen this app can act on. Naming
// both halves of the couple is the point: "Descendants of Truus" means
// nothing to her husband's side of the family, who know the branch by
// his surname.
export function branchChartTitle(
  t: TranslationFn,
  model: PrintModelOk,
  mode: string
): string {
  if (mode !== "branch") return t("printTitleFamily", { name: model.rootName });
  return model.partnerName
    ? t("printTitleCouple", {
        name: model.rootName,
        partner: model.partnerName,
      })
    : t("printTitleBranch", { name: model.rootName });
}

export function buildPrintDocument(opts: {
  t: TranslationFn;
  locale: Locale;
  model: PrintModelOk;
  mode: string;
  paper: PrintPaper;
  treeName: string;
  /** Injectable so a test isn't a function of the day it runs. */
  now?: Date;
}): PrintDocument {
  const { t, locale, model, mode, paper, treeName } = opts;
  const nf = locale === "en" ? "en-GB" : "nl-NL";

  const plan = planPrint(
    { width: model.width, height: model.height },
    { paper, blocks: chartBlocks(model) }
  );

  const printedOn = new Intl.DateTimeFormat(nf, { dateStyle: "long" }).format(
    opts.now ?? new Date()
  );
  const meta = [
    treeName,
    t("printSummary", {
      persons: model.personCount.toLocaleString(nf),
      generations: model.genSpan,
    }),
    t("printGeneratedOn", { date: printedOn }),
  ]
    .filter(Boolean)
    .join(" · ");

  const total = plan.sheets.length;
  // On a single sheet the number is noise. Across several it is the only
  // way to lay them out on the table in the right order, and with more
  // than one row the position matters as much as the number.
  const sheetLabels =
    total === 1
      ? [""]
      : plan.sheets.map((s) =>
          plan.rows > 1
            ? t("printSheetOfGrid", {
                n: s.index + 1,
                total,
                row: s.row + 1,
                col: s.col + 1,
              })
            : t("printSheetOf", { n: s.index + 1, total })
        );

  return {
    plan,
    title: branchChartTitle(t, model, mode),
    meta,
    footLeft: t("printAttribution", { app: t("appName") }),
    sheetLabels,
    sheetSummary:
      total === 1 ? t("printOnePage") : t("printSheetCount", { count: total }),
  };
}
