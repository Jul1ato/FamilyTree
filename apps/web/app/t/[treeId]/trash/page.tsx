import Link from "next/link";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { TrashList } from "./TrashList";

export const dynamic = "force-dynamic";

export default async function TrashPage({
  params,
}: {
  params: Promise<{ treeId: string }>;
}) {
  const { treeId } = await params;
  const db = await createSupabaseServerClient();

  const { data: entries, error } = await db
    .from("deletion_audit")
    .select(
      "id, original_person_id, person_name, deleted_at, deleted_by, restored_at, relations_snapshot"
    )
    .eq("tree_id", treeId)
    .is("restored_at", null)
    .order("deleted_at", { ascending: false });

  return (
    <main className="mx-auto max-w-2xl p-6">
      <div className="mb-6 flex items-baseline justify-between">
        <h2 className="text-xl font-semibold">Recently deleted</h2>
        <Link href={`/t/${treeId}/tree`} className="text-sm text-neutral-500 underline">
          Back to tree
        </Link>
      </div>

      {error ? (
        <div className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {error.message}
        </div>
      ) : null}

      <TrashList treeId={treeId} entries={entries ?? []} />
    </main>
  );
}
