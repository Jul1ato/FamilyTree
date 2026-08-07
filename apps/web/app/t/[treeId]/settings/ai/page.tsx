import Link from "next/link";
import { notFound } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getT } from "@/lib/i18n/server";
import { aiSettingsFromRow } from "@/lib/records/ai-settings";
import { configuredProviderIds } from "@/lib/records/providers";
import { AiSettingsForm } from "./AiSettingsForm";

// Mirrors settings/emails exactly: owner or admin, 404 for everyone else
// so the page's existence is not a signal either.
//
// The row is read with the caller's own client. tree_ai_settings' select
// policy is is_tree_member, so a member who somehow reaches this page
// still only sees their own tree's row — and the save action writes under
// the same RLS, where the real gate lives.
//
// No row is not an error: it means nobody has configured this tree, which
// is all of them today, and aiSettingsFromRow turns that into the
// cautious defaults.

export default async function AiSettingsPage({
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

  const { data: row } = await db
    .from("tree_ai_settings")
    .select("apply_mode, enabled_providers")
    .eq("tree_id", treeId)
    .maybeSingle();

  return (
    <main className="mx-auto max-w-2xl p-6">
      <div className="mb-6 flex items-baseline justify-between gap-3">
        <h2 className="text-xl font-semibold">{t("recSettingsTitle")}</h2>
        <Link
          href={`/t/${treeId}/tree-v6`}
          className="shrink-0 text-sm text-neutral-500 underline"
        >
          {t("backToTree")}
        </Link>
      </div>

      <p className="mb-6 text-sm text-neutral-600">{t("recSettingsIntro")}</p>

      <AiSettingsForm
        treeId={treeId}
        initial={aiSettingsFromRow(row)}
        configured={configuredProviderIds()}
      />
    </main>
  );
}
