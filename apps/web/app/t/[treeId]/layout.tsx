import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function TreeLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ treeId: string }>;
}) {
  const { treeId } = await params;

  const db = await createSupabaseServerClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) redirect(`/login?next=/t/${treeId}`);

  // RLS: this query returns 0 rows if the user isn't a member of the
  // tree, which is how we enforce tenant isolation.
  const { data: tree } = await db
    .from("trees")
    .select("id, name")
    .eq("id", treeId)
    .maybeSingle();

  if (!tree) notFound();

  // Fetch the viewer's role for this tree, for the header badge.
  const { data: membership } = await db
    .from("memberships")
    .select("role")
    .eq("tree_id", treeId)
    .eq("user_id", user.id)
    .maybeSingle();

  // Show a live count of restorable deletions in the header so users
  // can find the trash bin without hunting for it. Cheap thanks to the
  // partial index `deletion_audit_tree_idx WHERE restored_at IS NULL`.
  const { count: trashCount } = await db
    .from("deletion_audit")
    .select("*", { count: "exact", head: true })
    .eq("tree_id", treeId)
    .is("restored_at", null);

  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex items-center justify-between border-b border-neutral-200 bg-white px-4 py-3">
        <div className="flex items-center gap-3">
          <Link href="/trees" className="text-sm text-neutral-500 hover:text-neutral-900">
            ← trees
          </Link>
          <h1 className="text-base font-semibold">{tree.name}</h1>
          {membership?.role ? (
            <span className="rounded bg-neutral-100 px-2 py-0.5 text-xs text-neutral-600">
              {membership.role}
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-3 text-xs text-neutral-500">
          {membership?.role === "owner" ? (
            <Link
              href={`/t/${treeId}/members`}
              className="hover:text-neutral-900"
            >
              Members
            </Link>
          ) : null}
          <Link
            href={`/t/${treeId}/trash`}
            className="hover:text-neutral-900"
          >
            Trash{trashCount ? ` (${trashCount})` : ""}
          </Link>
          <span>{user.email}</span>
        </div>
      </header>
      <div className="flex-1">{children}</div>
    </div>
  );
}
