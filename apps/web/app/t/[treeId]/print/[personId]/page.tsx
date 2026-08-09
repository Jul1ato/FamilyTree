import { notFound } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { serviceSupabase } from "@/lib/supabase/service";
import { fetchRawPayload } from "@/lib/tree/fetch";
import { buildIndexes } from "@/lib/tree/indexes";
import { buildPrintModel } from "@/lib/tree/print-model";
import { buildPrintDocument, isPrintPaper } from "@/lib/tree/print-document";
import { printPageWidthPx, type PrintPaper } from "@/lib/tree/print-page";
import type { FilterMode } from "@/lib/tree/pedigree-v3";
import { BranchChartDocument } from "@/components/tree/BranchChartStatic";
import { PrintToolbar } from "@/components/tree/PrintToolbar";
import { getLocale, getT } from "@/lib/i18n/server";
import "@/components/tree/branch-chart.css";

// /t/[treeId]/print/[personId] — the tree as a document. Sits under the
// tree layout, so membership is already checked by the time this runs;
// the payload RPC re-checks it anyway, from the session, which is what
// actually decides what may be drawn.
//
// The output leaves the app — it becomes paper, or a PDF attached to an
// email — so this page is deliberately more conservative than the screen
// it came from. Hidden persons are never included, not even for an owner
// with "show hidden" on: a chart that goes out of the house cannot be
// un-sent, and nobody checks a toggle before pressing Print.

const MODES: ReadonlySet<string> = new Set([
  "everyone",
  "extended",
  "strict-lineage",
  "production",
  "branch",
]);

function gens(raw: string | undefined, max: number, fallback: number): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= max ? n : fallback;
}

export default async function PrintPage({
  params,
  searchParams,
}: {
  params: Promise<{ treeId: string; personId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { treeId, personId } = await params;
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) =>
    Array.isArray(v) ? v[0] : v;

  const rawMode = one(sp.view);
  const mode: FilterMode = MODES.has(rawMode ?? "")
    ? (rawMode as FilterMode)
    : "branch";
  const gensUp = gens(one(sp.gensUp), 19, 6);
  const gensDown = gens(one(sp.gensDown), 6, 6);
  const rawPaper = one(sp.paper);
  const paper: PrintPaper = isPrintPaper(rawPaper) ? rawPaper : "a4";

  const db = await createSupabaseServerClient();
  const t = await getT();
  const locale = await getLocale();

  const payload = await fetchRawPayload(db, treeId, false);
  if (payload.persons.length === 0) notFound();

  const indexes = buildIndexes(payload);
  const model = buildPrintModel(indexes, {
    focusedId: personId,
    mode,
    gensUp,
    gensDown,
  });

  const view = `view=${mode}&gensUp=${gensUp}&gensDown=${gensDown}`;
  const backHref = `/t/${treeId}/tree-v6/${personId}?${view}`;
  const paperHref = (p: PrintPaper) =>
    `/t/${treeId}/print/${personId}?${view}&paper=${p}`;

  if (model.kind !== "ok") {
    return (
      <div className="print-doc">
        <PrintToolbar
          printLabel={t("printButton")}
          printTip={t("printTip")}
          backHref={backHref}
          backLabel={t("printBackToTree")}
        />
        <div className="print-aside">
          <h1 className="text-lg font-semibold text-neutral-900">
            {model.kind === "too-large"
              ? t("printTooLargeTitle")
              : t("printEmpty")}
          </h1>
          {model.kind === "too-large" ? (
            <p className="mt-2 max-w-prose text-sm text-neutral-600">
              {t("printTooLargeBody", {
                count: model.personCount.toLocaleString(
                  locale === "en" ? "en-GB" : "nl-NL"
                ),
              })}
            </p>
          ) : null}
        </div>
      </div>
    );
  }

  // Read with the service client and cached by the tree layout already —
  // one more round-trip here is cheaper than threading it down.
  const { data: tree } = await serviceSupabase()
    .from("trees")
    .select("name")
    .eq("id", treeId)
    .maybeSingle();

  const doc = buildPrintDocument({
    t,
    locale,
    model,
    mode,
    paper,
    treeName: (tree?.name as string | undefined) ?? "",
  });

  return (
    <div
      className="print-doc"
      style={{ "--print-aside-w": `${printPageWidthPx(doc.plan)}px` } as React.CSSProperties}
    >
      <PrintToolbar
        printLabel={t("printButton")}
        printTip={t("printTip")}
        backHref={backHref}
        backLabel={t("printBackToTree")}
        paperLabel={t("printPaperLabel")}
        paperOptions={[
          {
            href: paperHref("a4"),
            label: t("printPaperA4"),
            sub: t("printPaperA4Sub"),
            active: paper === "a4",
          },
          {
            href: paperHref("sheet"),
            label: t("printPaperSheet"),
            sub: t("printPaperSheetSub"),
            active: paper === "sheet",
          },
        ]}
        sheetSummary={doc.sheetSummary}
        pdf={{ model, doc, fileName: doc.fileName }}
        downloadLabel={t("printDownloadPdf")}
        downloadBusyLabel={t("printDownloadPdfBusy")}
        downloadErrorLabel={t("printDownloadPdfError")}
      />
      <BranchChartDocument model={model} doc={doc} />
    </div>
  );
}
