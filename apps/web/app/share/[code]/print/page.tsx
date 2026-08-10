import type { Metadata } from "next";
import { serviceSupabase } from "@/lib/supabase/service";
import { resolveShareForPage, type ShareReader } from "@/lib/tree/branch-share";
import { fetchRawPayload } from "@/lib/tree/fetch";
import { buildIndexes } from "@/lib/tree/indexes";
import { buildPrintModel } from "@/lib/tree/print-model";
import { buildPrintDocument, isPrintPaper } from "@/lib/tree/print-document";
import { printPageWidthPx, type PrintPaper } from "@/lib/tree/print-page";
import { BranchChartDocument } from "@/components/tree/BranchChartStatic";
import { PrintToolbar } from "@/components/tree/PrintToolbar";
import { getLocale, getT } from "@/lib/i18n/server";
import type { TranslationFn } from "@/lib/i18n/translations";
import "@/components/tree/branch-chart.css";

// /share/[code]/print — the same scope as /share/[code], reduced to a
// document. Split out from the interactive viewer rather than folded
// into it: this route stays a plain server component with no client
// bundle, which is what lets it produce finished HTML for the print
// dialog instead of a page that has to be interactive first.
//
// Safety notes carried over from when this WAS the whole share page:
//
//   * The payload is read with the SERVICE client, which has no
//     auth.uid(). `get_tree_payload_slim` filters hidden persons on
//     `p_include_hidden AND can_manage_privacy()`, so under the service
//     role hidden people are stripped unconditionally — passing `true`
//     here would change nothing. We pass `false` regardless.
//   * The visitor is then narrowed again, to the share's scope:
//     buildPrintModel runs `computeRelatedSet(..., share.mode)` and
//     only those people are rendered. Nobody outside that set exists on
//     this page.
//
// force-dynamic is the feature, not an optimisation: the reason to send
// a link rather than a PDF is that the link keeps up with the tree.

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  // A capability URL in a search index is a capability URL given away.
  robots: { index: false, follow: false },
};

function GonePanel({
  t,
  reason,
}: {
  t: TranslationFn;
  reason: "revoked" | "unknown";
}) {
  return (
    <main className="print-doc">
      <div className="print-aside">
        <h1 className="text-lg font-semibold text-neutral-900">{t("shareGoneTitle")}</h1>
        <p className="mt-2 max-w-prose text-sm text-neutral-600">
          {reason === "revoked" ? t("shareGoneRevokedBody") : t("shareGoneInvalidBody")}
        </p>
        <p className="mt-2 max-w-prose text-sm text-neutral-500">{t("shareGoneAskFamily")}</p>
      </div>
    </main>
  );
}

export default async function SharedBranchPrintPage({
  params,
  searchParams,
}: {
  params: Promise<{ code: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { code } = await params;
  const sp = await searchParams;
  const rawPaper = Array.isArray(sp.paper) ? sp.paper[0] : sp.paper;
  const paper: PrintPaper = isPrintPaper(rawPaper) ? rawPaper : "a4";
  const sv = serviceSupabase();

  const t = await getT();
  const locale = await getLocale();

  const resolution = await resolveShareForPage(sv as unknown as ShareReader, code);
  if (resolution.state !== "ok") {
    return <GonePanel t={t} reason={resolution.state} />;
  }
  const share = resolution.share;

  const payload = await fetchRawPayload(sv, share.treeId, false);
  const indexes = buildIndexes(payload);
  const model = buildPrintModel(indexes, {
    focusedId: share.rootPersonId,
    mode: share.mode,
    gensUp: share.gensUp,
    gensDown: share.gensDown,
  });

  const { data: tree } = await sv
    .from("trees")
    .select("name")
    .eq("id", share.treeId)
    .maybeSingle();
  const treeName = (tree?.name as string | undefined) ?? "";
  const nf = locale === "en" ? "en-GB" : "nl-NL";

  const backHref = `/share/${code}`;

  // A share whose root has since been deleted (or, on a large "everyone"
  // scope, emptied by a hidden-persons edge case) resolves to nothing to
  // draw. This is a dead-link case, not a 404 case — the same friendly
  // panel as a revoked link, not notFound().
  if (model.kind === "empty") {
    return <GonePanel t={t} reason="revoked" />;
  }

  if (model.kind === "too-large") {
    return (
      <main className="print-doc">
        <PrintToolbar
          printLabel={t("printButton")}
          printTip={t("printTip")}
          backHref={backHref}
          backLabel={t("printBackToTree")}
        />
        <div className="print-aside">
          <h1 className="text-lg font-semibold text-neutral-900">
            {t("printTooLargeTitle")}
          </h1>
          <p className="mt-2 max-w-prose text-sm text-neutral-600">
            {t("printTooLargeBody", {
              count: model.personCount.toLocaleString(nf),
            })}
          </p>
        </div>
      </main>
    );
  }

  const doc = buildPrintDocument({
    t,
    locale,
    model,
    mode: share.mode,
    paper,
    treeName,
  });

  return (
    <main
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
            href: `/share/${code}/print?paper=a4`,
            label: t("printPaperA4"),
            sub: t("printPaperA4Sub"),
            active: paper === "a4",
          },
          {
            href: `/share/${code}/print?paper=sheet`,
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
      <p className="print-hide print-aside rounded-md bg-white/70 px-3 py-2 text-[12px] text-neutral-600">
        {t("sharePageLiveNote")}
      </p>
      <BranchChartDocument model={model} doc={doc} />
    </main>
  );
}
