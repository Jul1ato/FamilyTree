import Link from "next/link";
import { notFound } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getT } from "@/lib/i18n/server";
import { yearOf } from "@/lib/date";
import { HiddenPersonsList } from "./HiddenPersonsList";

export default async function PrivacySettingsPage({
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

  // Only owners and admins land here. Anyone else 404s — same shape as
  // non-member access to the tree root so we don't leak that the page
  // exists.
  const { data: membership } = await db
    .from("memberships")
    .select("role")
    .eq("tree_id", treeId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!membership || (membership.role !== "owner" && membership.role !== "admin")) {
    notFound();
  }

  // Pull every hidden person. Typical trees have a handful, so a flat
  // list is fine — if this ever grows into hundreds, paginate.
  const { data: hiddenPersons } = await db
    .from("persons")
    .select("id, name, first_name, surname, birth_date, death_date, updated_at")
    .eq("tree_id", treeId)
    .eq("hidden", true)
    .order("updated_at", { ascending: false });

  return (
    <main className="mx-auto max-w-2xl p-6">
      <div className="mb-6 flex items-baseline justify-between">
        <h2 className="text-xl font-semibold">{t("privacySettingsTitle")}</h2>
        <Link href={`/t/${treeId}/tree-v6`} className="text-sm text-neutral-500 underline">
          {t("backToTree")}
        </Link>
      </div>

      <p className="mb-6 text-sm text-neutral-600">{t("privacySettingsIntro")}</p>

      <HiddenPersonsList
        treeId={treeId}
        persons={(hiddenPersons ?? []).map((p) => ({
          id: p.id as string,
          name: (p.name as string) ?? "",
          firstName: (p.first_name as string) ?? "",
          surname: (p.surname as string) ?? "",
          birthDate: yearOf(p.birth_date as string | null),
          deathDate: yearOf(p.death_date as string | null),
          updatedAt: (p.updated_at as string) ?? "",
        }))}
      />
    </main>
  );
}
