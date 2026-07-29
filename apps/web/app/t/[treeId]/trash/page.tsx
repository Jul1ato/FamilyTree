import Link from "next/link";
import { unstable_cache } from "next/cache";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { serviceSupabase } from "@/lib/supabase/service";
import { isTreeMember } from "@/lib/auth/member-gate";
import { TrashList } from "./TrashList";
import { getT } from "@/lib/i18n/server";

// Self-gating: verifies membership before the service-role read.
async function cachedTrashEntries(treeId: string, userId: string | null) {
  if (!userId || !(await isTreeMember(treeId, userId))) {
    return { data: [], error: null };
  }
  return unstable_cache(
    async () => {
      const sv = serviceSupabase();
      const { data, error } = await sv
        .from("deletion_audit")
        .select(
          "id, original_person_id, person_name, deleted_at, deleted_by, restored_at, relations_snapshot"
        )
        .eq("tree_id", treeId)
        .is("restored_at", null)
        .order("deleted_at", { ascending: false });

      return { data: data ?? [], error };
    },
    [`trash-entries:${treeId}`],
    { tags: [`trash:${treeId}`] }
  )();
}

export default async function TrashPage({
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
  const user = session?.user ?? null;

  const [{ data: membership }, { data: tree }, { data: entries, error }] =
    await Promise.all([
      user
        ? db
            .from("memberships")
            .select("role")
            .eq("tree_id", treeId)
            .eq("user_id", user.id)
            .maybeSingle()
        : Promise.resolve({ data: null }),
      db.from("trees").select("owner_id").eq("id", treeId).maybeSingle(),
      cachedTrashEntries(treeId, user?.id ?? null),
    ]);

  const canPurge = !!(
    user &&
    (membership?.role === "owner" || tree?.owner_id === user.id)
  );

  return (
    <main className="mx-auto max-w-2xl p-6">
      <div className="mb-6 flex items-baseline justify-between">
        <h2 className="text-xl font-semibold">{t("recentlyDeleted")}</h2>
        <Link href={`/t/${treeId}/tree-v6`} className="text-sm text-neutral-500 underline">
          {t("backToTree")}
        </Link>
      </div>

      {error ? (
        <div className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {error.message}
        </div>
      ) : null}

      <TrashList
        treeId={treeId}
        entries={entries ?? []}
        canPurge={canPurge}
      />
    </main>
  );
}
