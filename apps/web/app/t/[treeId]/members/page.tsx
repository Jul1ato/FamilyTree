import Link from "next/link";
import { unstable_cache } from "next/cache";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { serviceSupabase } from "@/lib/supabase/service";
import { MembersManager } from "./MembersManager";
import { listMembers } from "./actions";
import { getT } from "@/lib/i18n/server";

interface CachedMembersData {
  invites: Array<{
    id: string;
    code: string;
    role: string;
    created_at: string;
    expires_at: string | null;
    accepted_at: string | null;
    accepted_by: string | null;
  }>;
  members: Array<{
    userId: string;
    email: string;
    role: "owner" | "editor" | "viewer";
    addedAt: string;
  }>;
  memberError: string | null;
}

function cachedMembersData(treeId: string) {
  return unstable_cache(
    async () => {
      const sv = serviceSupabase();
      const [{ data: invites }, { members, error: memberError }] = await Promise.all([
        sv
          .from("tree_invites")
          .select("id, code, role, created_at, expires_at, accepted_at, accepted_by")
          .eq("tree_id", treeId)
          .order("created_at", { ascending: false }),
        await listMembers(treeId),
      ]);

      return {
        invites: invites ?? [],
        members,
        memberError,
      };
    },
    [`members-data:${treeId}`],
    { tags: [`members:${treeId}`] }
  );
}

export default async function MembersPage({
  params,
}: {
  params: Promise<{ treeId: string }>;
}) {
  const { treeId } = await params;
  const db = await createSupabaseServerClient();
  const t = await getT();

  // Session read is cookie-only — middleware already validated the
  // JWT for this request, so no network round-trip.
  const {
    data: { session },
  } = await db.auth.getSession();
  const user = session?.user ?? null;

  // Check membership on every request (security boundary — must not serve
  // cached data to a revoked user). Then fetch cached members data only if owner.
  const { data: myMembership } = await db
    .from("memberships")
    .select("role")
    .eq("tree_id", treeId)
    .eq("user_id", user?.id ?? "")
    .maybeSingle();

  const isOwner = myMembership?.role === "owner";

  const { members, memberError, invites } = isOwner
    ? await cachedMembersData(treeId)()
    : { members: [], memberError: null, invites: [] };

  return (
    <main className="mx-auto max-w-2xl p-6">
      <div className="mb-6 flex items-baseline justify-between">
        <h2 className="text-xl font-semibold">{t("members")}</h2>
        <Link href={`/t/${treeId}/tree`} className="text-sm text-neutral-500 underline">
          {t("backToTree")}
        </Link>
      </div>

      {!isOwner ? (
        <div className="rounded border border-neutral-200 bg-white p-4 text-sm text-neutral-600">
          {t("notOwnerMsg")}{" "}
          <span className="rounded bg-neutral-100 px-2 py-0.5 text-xs">
            {myMembership?.role ?? "—"}
          </span>
        </div>
      ) : (
        <>
          {memberError ? (
            <div className="mb-4 rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">
              <div className="font-medium">Couldn&apos;t load members</div>
              <div className="mt-1 font-mono text-xs">{memberError}</div>
              <div className="mt-2 text-xs text-red-700">
                If this says <code>function list_tree_members(...) does not exist</code>,
                the database migrations haven&apos;t been applied to this Supabase project.
                Run <code>supabase db push</code> or apply migration 0006 in the SQL editor.
              </div>
            </div>
          ) : null}
          <MembersManager
            treeId={treeId}
            currentUserId={user?.id ?? ""}
            members={members}
            invites={invites ?? []}
          />
        </>
      )}
    </main>
  );
}
