import Link from "next/link";
import { notFound } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getT } from "@/lib/i18n/server";
import { settingsFromRow } from "@/lib/digest/tree-email-settings";
import { EmailSettingsForm } from "./EmailSettingsForm";

// Mirrors settings/privacy and settings/export exactly: owner or admin,
// 404 for everyone else so the page's existence is not a signal either.
//
// The row is read with the caller's own client, not the service role.
// tree_email_settings' select policy is is_tree_member, so a member who
// somehow reaches this page still only sees their own tree's row — and
// the save action writes under the same RLS, where the real gate lives.
//
// No row is not an error. It means this tree has never been configured,
// which is the majority of them, and settingsFromRow turns that into the
// defaults the crons use.

export default async function EmailSettingsPage({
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
    .from("tree_email_settings")
    .select("digest_frequency, story_frequency, digest_roles, story_roles")
    .eq("tree_id", treeId)
    .maybeSingle();

  return (
    <main className="mx-auto max-w-2xl p-6">
      <div className="mb-6 flex items-baseline justify-between">
        <h2 className="text-xl font-semibold">{t("emailSettingsTitle")}</h2>
        <Link
          href={`/t/${treeId}/tree-v6`}
          className="text-sm text-neutral-500 underline"
        >
          {t("backToTree")}
        </Link>
      </div>

      <p className="mb-6 text-sm text-neutral-600">{t("emailSettingsIntro")}</p>

      <EmailSettingsForm treeId={treeId} initial={settingsFromRow(row)} />
    </main>
  );
}
