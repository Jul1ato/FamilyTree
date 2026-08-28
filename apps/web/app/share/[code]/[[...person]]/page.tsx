import type { Metadata } from "next";
import { cookies } from "next/headers";
import { serviceSupabase } from "@/lib/supabase/service";
import { resolveShareForPage, type ShareReader } from "@/lib/tree/branch-share";
import { fetchRawPayload } from "@/lib/tree/fetch";
import { restrictPayloadToShare } from "@/lib/tree/share-payload";
import { shareUnlockCookieName, sharePasswordOk } from "@/lib/tree/share-password";
import { PasswordGate } from "@/components/share/PasswordGate";
import type { FilterMode } from "@/lib/tree/pedigree-v3";
import { FamilyTreeViewerV6 } from "@/components/tree/FamilyTreeViewerV6";
import { getT } from "@/lib/i18n/server";
import type { TranslationFn } from "@/lib/i18n/translations";

// /share/[code] — one scope of one tree, to anyone holding the link.
// Unlike the print route next door, this is the actual interactive
// viewer: pan, zoom, search, click through relatives. What keeps it safe
// is not this page — it's that the viewer is handed a `share` prop
// instead of a treeId session, so its ONE data source is
// /api/share/{code}/payload, which is already narrowed to the share's
// scope and sanitized before it ever reaches the browser. This page's
// own job is small: resolve the code, explain a dead link plainly
// instead of a bare 404, and pick what the URL focuses on.
//
// force-dynamic is the feature, not an optimisation: the reason to send
// a link rather than a PDF is that the link keeps up with the tree.

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  // A capability URL in a search index is a capability URL given away.
  robots: { index: false, follow: false },
};

const UUID = /^[0-9a-f-]{36}$/i;

// The heading a reader who has never seen this app can act on, reusing
// the same phrases the print title and the toolbar's own scope picker
// already carry — no new copy to translate or keep in sync.
function shareScopeHeading(t: TranslationFn, mode: FilterMode, rootName: string): string {
  if (mode === "everyone") return t("toolbarViewEveryone");
  if (mode === "branch") return t("printTitleBranch", { name: rootName });
  return t("printTitleFamily", { name: rootName });
}

function GonePanel({
  t,
  reason,
}: {
  t: TranslationFn;
  reason: "revoked" | "unknown" | "expired";
}) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center p-6">
      <div className="rounded border border-neutral-200 bg-white p-4">
        <h1 className="text-lg font-semibold text-neutral-900">{t("shareGoneTitle")}</h1>
        <p className="mt-2 text-sm text-neutral-600">
          {reason === "revoked"
            ? t("shareGoneRevokedBody")
            : reason === "expired"
            ? t("shareGoneExpiredBody")
            : t("shareGoneInvalidBody")}
        </p>
        <p className="mt-3 text-sm text-neutral-500">{t("shareGoneAskFamily")}</p>
      </div>
    </main>
  );
}

export default async function SharedBranchViewerPage({
  params,
}: {
  params: Promise<{ code: string; person?: string[] }>;
}) {
  const { code, person } = await params;
  const sv = serviceSupabase();
  const t = await getT();

  // Cast for the same reason the payload route does: structurally
  // checking the real client against ShareReader sends the compiler
  // into PostgREST's generic depth limit.
  const resolution = await resolveShareForPage(sv as unknown as ShareReader, code);
  if (resolution.state !== "ok") {
    return <GonePanel t={t} reason={resolution.state} />;
  }
  const share = resolution.share;

  const cookieStore = await cookies();
  const unlockCookie = cookieStore.get(shareUnlockCookieName(code))?.value;
  if (!sharePasswordOk(share.passwordHash, code, unlockCookie)) {
    return <PasswordGate code={code} />;
  }

  const raw = await fetchRawPayload(sv, share.treeId, false);
  const restricted = restrictPayloadToShare(raw, {
    rootPersonId: share.rootPersonId,
    mode: share.mode,
    gensUp: share.gensUp,
    gensDown: share.gensDown,
    showPhotos: share.showPhotos,
    hideLiving: share.hideLiving,
    yearOnlyDates: share.yearOnlyDates,
  });
  // The root vanished after the link was minted (person deleted). Same
  // friendly explanation as a revoked link — a visitor cannot tell the
  // two apart, and shouldn't have to.
  if (!restricted) {
    return <GonePanel t={t} reason="revoked" />;
  }

  const rootName =
    restricted.persons.find((p) => p.id === share.rootPersonId)?.name ?? "";

  // A deep-linked person must actually be in the shared scope — a stale
  // or tampered URL falls back to the root rather than leaking whether
  // the id exists anywhere else in the tree.
  const deepId = person?.[0];
  const focus =
    deepId && UUID.test(deepId) && restricted.persons.some((p) => p.id === deepId)
      ? deepId
      : share.rootPersonId;

  const { data: tree } = await sv
    .from("trees")
    .select("name")
    .eq("id", share.treeId)
    .maybeSingle();
  const treeName = (tree?.name as string | undefined) ?? "";

  return (
    <div className="flex h-dvh flex-col">
      {/* Share links get opened on phones more than any other surface.
          Safe-area padding (viewportFit: cover) and the live-data note
          hidden below sm keep this header to one compact row there. */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-neutral-200 bg-white pb-3 pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pt-[max(0.75rem,env(safe-area-inset-top))]">
        <div className="min-w-0">
          <h1 className="truncate text-base font-semibold text-neutral-900">
            {treeName}
          </h1>
          <p className="truncate text-xs text-neutral-500">
            {shareScopeHeading(t, share.mode, rootName)}
          </p>
        </div>
        <p className="hidden max-w-sm text-right text-[11px] text-neutral-400 sm:block">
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
            mode: share.mode,
            gensUp: share.gensUp,
            gensDown: share.gensDown,
            showNotes: share.showNotes,
          }}
        />
      </div>
    </div>
  );
}
