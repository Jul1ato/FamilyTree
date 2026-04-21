import Link from "next/link";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { MembersManager } from "./MembersManager";
import { listMembers } from "./actions";

export const dynamic = "force-dynamic";

export default async function MembersPage({
  params,
}: {
  params: Promise<{ treeId: string }>;
}) {
  const { treeId } = await params;
  const db = await createSupabaseServerClient();

  // Only owners can manage members. Everyone else just sees their own role.
  const {
    data: { user },
  } = await db.auth.getUser();
  const { data: myMembership } = await db
    .from("memberships")
    .select("role")
    .eq("tree_id", treeId)
    .eq("user_id", user?.id ?? "")
    .maybeSingle();

  const isOwner = myMembership?.role === "owner";

  // Invites are RLS-filtered to owners. Non-owners get an empty list here.
  const { data: invites } = await db
    .from("tree_invites")
    .select("id, code, role, created_at, expires_at, accepted_at, accepted_by")
    .eq("tree_id", treeId)
    .order("created_at", { ascending: false });

  const members = isOwner ? await listMembers(treeId) : [];

  return (
    <main className="mx-auto max-w-2xl p-6">
      <div className="mb-6 flex items-baseline justify-between">
        <h2 className="text-xl font-semibold">Members</h2>
        <Link href={`/t/${treeId}/tree`} className="text-sm text-neutral-500 underline">
          Back to tree
        </Link>
      </div>

      {!isOwner ? (
        <div className="rounded border border-neutral-200 bg-white p-4 text-sm text-neutral-600">
          Only the tree owner can manage members and invites. Your current
          role:{" "}
          <span className="rounded bg-neutral-100 px-2 py-0.5 text-xs">
            {myMembership?.role ?? "—"}
          </span>
        </div>
      ) : (
        <MembersManager
          treeId={treeId}
          currentUserId={user?.id ?? ""}
          members={members}
          invites={invites ?? []}
        />
      )}
    </main>
  );
}
