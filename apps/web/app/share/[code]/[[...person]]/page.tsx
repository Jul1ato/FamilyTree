import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { serviceSupabase } from "@/lib/supabase/service";
import { resolveBranchShare, type ShareReader } from "@/lib/tree/branch-share";
import { fetchRawPayload } from "@/lib/tree/fetch";
import { restrictPayloadToBranch } from "@/lib/tree/share-payload";
import { FamilyTreeViewerV6 } from "@/components/tree/FamilyTreeViewerV6";
import { getT } from "@/lib/i18n/server";

// /share/[code] — one branch of one tree, to anyone holding the link.
// Unlike the print route next door, this is the actual interactive
// viewer: pan, zoom, search, click through relatives. What keeps it safe
// is not this page — it's that the viewer is handed a `share` prop
// instead of a treeId session, so its ONE data source is
// /api/share/{code}/payload, which is already narrowed to the branch and
// sanitized before it ever reaches the browser. This page's own job is
// small: resolve the code, 404 if it's dead, and pick what the URL
// focuses on.
//
// force-dynamic is the feature, not an optimisation: the reason to send
// a link rather than a PDF is that the link keeps up with the tree.

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  // A capability URL in a search index is a capability URL given away.
  robots: { index: false, follow: false },
};

const UUID = /^[0-9a-f-]{36}$/i;

export default async function SharedBranchViewerPage({
  params,
}: {
  params: Promise<{ code: string; person?: string[] }>;
}) {
  const { code, person } = await params;
  const sv = serviceSupabase();

  // Cast for the same reason the payload route does: structurally
  // checking the real client against ShareReader sends the compiler
  // into PostgREST's generic depth limit.
  const share = await resolveBranchShare(sv as unknown as ShareReader, code);
  if (!share) notFound();

  const raw = await fetchRawPayload(sv, share.treeId, false);
  const restricted = restrictPayloadToBranch(
    raw,
    share.rootPersonId,
    share.gensDown
  );
  if (!restricted) notFound();

  const rootName =
    restricted.persons.find((p) => p.id === share.rootPersonId)?.name ?? "";

  // A deep-linked person must actually be in the shared branch — a stale
  // or tampered URL falls back to the root rather than leaking whether
  // the id exists anywhere else in the tree.
  const deepId = person?.[0];
  const focus =
    deepId && UUID.test(deepId) && restricted.persons.some((p) => p.id === deepId)
      ? deepId
      : share.rootPersonId;

  const t = await getT();

  const { data: tree } = await sv
    .from("trees")
    .select("name")
    .eq("id", share.treeId)
    .maybeSingle();
  const treeName = (tree?.name as string | undefined) ?? "";

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-neutral-200 bg-white px-4 py-3">
        <div className="min-w-0">
          <h1 className="truncate text-base font-semibold text-neutral-900">
            {treeName}
          </h1>
          <p className="truncate text-xs text-neutral-500">
            {t("printTitleBranch", { name: rootName })}
          </p>
        </div>
        <p className="max-w-sm text-right text-[11px] text-neutral-400">
          {t("sharePageLiveNote")}
        </p>
      </header>
      <div className="min-h-0 flex-1 overflow-hidden">
        <FamilyTreeViewerV6
          treeId={share.treeId}
          focusedId={focus}
          share={{
            code,
            rootPersonId: share.rootPersonId,
            gensDown: share.gensDown,
          }}
        />
      </div>
    </div>
  );
}
