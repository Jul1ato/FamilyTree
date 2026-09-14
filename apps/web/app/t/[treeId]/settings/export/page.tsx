import Link from "next/link";
import { notFound } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getT } from "@/lib/i18n/server";
import { ExportPanel } from "./ExportPanel";

// Mirrors settings/privacy's gating exactly: owner or admin, 404 for
// everyone else, so the page's existence is not a signal either.
//
// The route itself re-checks with can_manage_privacy — this page decides
// whether to render a link, the route decides whether to hand over the
// data, and neither trusts the other.

export default async function ExportSettingsPage({
  params,
}: {
  params: Promise<{ treeId: string }>;
}) {
  const { treeId } = await params;
  const t = await getT();

  const db = await createSupabaseServerClient();
  const {
    data: { session },
  } = await db.auth.getSession();
  const user = session?.user;
  if (!user) notFound();

  const { data: membership } = await db
    .from("memberships")
    .select("role")
    .eq("tree_id", treeId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!membership || (membership.role !== "owner" && membership.role !== "admin")) {
    notFound();
  }

  // Counts for the manifest. Cheap head-only queries — the point is to
  // tell the user what they are about to download before they download
  // it, not to preview the file.
  const [{ count: personCount }, { count: relationCount }, { count: hiddenCount }] =
    await Promise.all([
      db.from("persons").select("id", { count: "exact", head: true }).eq("tree_id", treeId),
      db.from("relations").select("id", { count: "exact", head: true }).eq("tree_id", treeId),
      db
        .from("persons")
        .select("id", { count: "exact", head: true })
        .eq("tree_id", treeId)
        .eq("hidden", true),
    ]);

  return (
    <main data-perf-ready="true" className="mx-auto max-w-2xl p-6">
      <div className="mb-6 flex items-baseline justify-between">
        <h2 className="text-xl font-semibold">{t("exportSettingsTitle")}</h2>
        <Link href={`/t/${treeId}/tree-v6`} className="text-sm text-neutral-500 underline">
          {t("backToTree")}
        </Link>
      </div>

      <ExportPanel
        treeId={treeId}
        personCount={personCount ?? 0}
        relationCount={relationCount ?? 0}
        hiddenCount={hiddenCount ?? 0}
      />
    </main>
  );
}
