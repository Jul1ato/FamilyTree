import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { serviceSupabase } from "@/lib/supabase/service";
import { resolveBranchShare, type ShareReader } from "@/lib/tree/branch-share";
import { fetchRawPayload } from "@/lib/tree/fetch";
import { buildIndexes } from "@/lib/tree/indexes";
import { buildPrintModel } from "@/lib/tree/print-model";
import {
  BranchChartStatic,
  branchChartTitle,
} from "@/components/tree/BranchChartStatic";
import { PrintToolbar } from "@/components/tree/PrintToolbar";
import { getLocale, getT } from "@/lib/i18n/server";
import "@/components/tree/branch-chart.css";

// /share/[code] — one branch of one tree, to anyone holding the link.
//
// This is the only page in the app that serves family data to someone
// with no account, so it is worth being explicit about what keeps it
// safe:
//
//   * The payload is read with the SERVICE client, which has no
//     auth.uid(). `get_tree_payload_slim` filters hidden persons on
//     `p_include_hidden AND can_manage_privacy()`, so under the service
//     role hidden people are stripped unconditionally — passing `true`
//     here would change nothing. We pass `false` regardless.
//   * The visitor is then narrowed again, to the branch: buildPrintModel
//     runs `computeRelatedSet(..., "branch")` and only those people are
//     rendered. Nobody outside that set exists on this page.
//   * What is sent is finished HTML. There is no payload in the client,
//     no API the page calls, and nothing to click through to.
//
// force-dynamic is the feature, not an optimisation: the reason to send
// a link rather than a PDF is that the link keeps up with the tree.

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  // A capability URL in a search index is a capability URL given away.
  robots: { index: false, follow: false },
};

export default async function SharedBranchPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  const sv = serviceSupabase();

  // Cast because structurally checking the Supabase client against
  // ShareReader sends the compiler into PostgREST's generic depth limit;
  // the call is one select on one table, and the test suite exercises it
  // against the same interface.
  const share = await resolveBranchShare(sv as unknown as ShareReader, code);
  if (!share) notFound();

  const t = await getT();
  const locale = await getLocale();

  const payload = await fetchRawPayload(sv, share.treeId, false);
  const indexes = buildIndexes(payload);
  const model = buildPrintModel(indexes, {
    focusedId: share.rootPersonId,
    mode: "branch",
    gensDown: share.gensDown,
  });

  const { data: tree } = await sv
    .from("trees")
    .select("name")
    .eq("id", share.treeId)
    .maybeSingle();
  const treeName = (tree?.name as string | undefined) ?? "";
  const nf = locale === "en" ? "en-GB" : "nl-NL";

  // A branch whose root has since been hidden, or emptied, resolves to
  // nothing to draw. 404 rather than an empty chart: the honest reading
  // is that this link no longer names anything.
  if (model.kind === "empty") notFound();

  if (model.kind === "too-large") {
    return (
      <main className="print-sheet">
        <h1 className="text-lg font-semibold text-neutral-900">
          {t("printTooLargeTitle")}
        </h1>
        <p className="mt-2 max-w-prose text-sm text-neutral-600">
          {t("printTooLargeBody", {
            count: model.personCount.toLocaleString(nf),
          })}
        </p>
      </main>
    );
  }

  return (
    <main className="print-sheet">
      <PrintToolbar printLabel={t("printButton")} hint={t("printHint")} />
      <header className="mb-4">
        <h1 className="text-xl font-semibold text-neutral-900">
          {branchChartTitle(t, model, "branch")}
        </h1>
        <p className="mt-1 text-[12px] text-neutral-500">
          {treeName}
          {treeName ? " · " : ""}
          {t("printSummary", {
            persons: model.personCount.toLocaleString(nf),
            generations: model.genSpan,
          })}
        </p>
        <p className="print-hide mt-2 max-w-prose rounded-md bg-neutral-50 px-3 py-2 text-[12px] text-neutral-600">
          {t("sharePageLiveNote")}
        </p>
      </header>
      <BranchChartStatic model={model} />
    </main>
  );
}
