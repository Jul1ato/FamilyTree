import { notFound } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { serviceSupabase } from "@/lib/supabase/service";
import { fetchRawPayload } from "@/lib/tree/fetch";
import { buildIndexes } from "@/lib/tree/indexes";
import { buildPrintModel } from "@/lib/tree/print-model";
import { buildPrintDocument, isPrintPaper } from "@/lib/tree/print-document";
import { type PrintPaper } from "@/lib/tree/print-page";
import type { FilterMode } from "@/lib/tree/pedigree-v3";
import { BranchChartDocument, BranchChartPreview } from "@/components/tree/BranchChartStatic";
import { PrintOptions } from "@/components/tree/PrintOptions";
import { scopePrintPayload, type PrintChart, type PrintFacts, type PrintStyle } from "@/lib/tree/print-options";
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
  return Number.isInteger(n) && n >= 1 && (n <= max || n === 99) ? n : fallback;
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
  const gensDown = gens(one(sp.gensDown), 19, 6);
  const rawPaper = one(sp.paper);
  const paper: PrintPaper = isPrintPaper(rawPaper) ? rawPaper : "sheet";

  const db = await createSupabaseServerClient();
  const t = await getT();
  const locale = await getLocale();

  const payload = await fetchRawPayload(db, treeId, false);
  if (payload.persons.length === 0) notFound();

  const focusedId = payload.persons.some(p => p.id === one(sp.person)) ? one(sp.person)! : personId;
  const chart = ["ancestors", "descendants", "hourglass", "close", "everyone"].includes(one(sp.chart) ?? "") ? one(sp.chart) as PrintChart : "current";
  const style: PrintStyle = one(sp.style) === "sepia" ? "sepia" : one(sp.style) === "mono" ? "mono" : "classic";
  const facts: PrintFacts = ["names", "birth", "death"].includes(one(sp.facts) ?? "") ? one(sp.facts) as PrintFacts : "years";
  const orientation = one(sp.orientation) === "portrait" ? "portrait" : one(sp.orientation) === "landscape" ? "landscape" : "auto";
  const size = one(sp.size) === "large" ? "large" : one(sp.size) === "comfortable" ? "comfortable" : "standard";
  const title = one(sp.title)?.slice(0, 100) ?? "";
  const indexes = buildIndexes(chart === "current" ? payload : scopePrintPayload(payload, focusedId, chart, gensUp, gensDown));
  const model = buildPrintModel(indexes, {
    focusedId,
    mode: chart === "current" ? mode : "everyone",
    style,
    facts,
    gensUp,
    gensDown,
  });

  const view = `view=${mode}&gensUp=${gensUp}&gensDown=${gensDown}`;
  const backHref = `/t/${treeId}/tree-v6/${personId}?${view}`;
  const options = <PrintOptions locale={locale} action={`/t/${treeId}/print/${personId}`} persons={payload.persons.map(p => ({ id: p.id, name: p.name })).sort((a, b) => a.name.localeCompare(b.name))} values={{ chart, person: focusedId, title, view: mode, gensUp: String(gensUp), gensDown: String(gensDown), paper, style, facts, orientation, size }} />;

  if (model.kind !== "ok") {
    return (
      <div className="print-doc">
        {options}
        <PrintToolbar
          showPrint={false}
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
    mode: chart === "current" ? mode : chart === "descendants" ? "branch" : "family",
    paper,
    treeName: (tree?.name as string | undefined) ?? "",
    title,
    orientation,
    minScale: size === "large" ? 1.2 : size === "comfortable" ? 0.9 : undefined,
  });

  const previewDoc = paper === "sheet" ? doc : buildPrintDocument({ t, locale, model, mode: chart === "current" ? mode : "family", paper: "sheet", treeName: (tree?.name as string | undefined) ?? "", title });

  return (
    <div className="print-doc">
      {options}
      <BranchChartPreview model={model} doc={previewDoc} />
      <PrintToolbar
        showPrint={paper !== "sheet"}
        printLabel={t("printButton")}
        printTip={t("printTip")}
        backHref={backHref}
        backLabel={t("printBackToTree")}
        sheetSummary={paper !== "sheet" ? doc.sheetSummary : undefined}
        pdf={{ model, doc, fileName: doc.fileName }}
        downloadLabel={t("printDownloadPdf")}
        downloadBusyLabel={t("printDownloadPdfBusy")}
        downloadErrorLabel={t("printDownloadPdfError")}
      />
      <div className="chart-print-output"><BranchChartDocument model={model} doc={doc} /></div>
    </div>
  );
}
