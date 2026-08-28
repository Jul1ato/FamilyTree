import Link from "next/link";
import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureFreshSession } from "@/lib/supabase/ensure-session";
import { needsMfaChallenge } from "@/lib/auth/mfa-routing-gate";
import { getT } from "@/lib/i18n/server";
import { treeRoleLabel } from "@/lib/i18n/role-label";
import { memberAvatarUrl } from "@/lib/members/profiles";
import { AccountMenu } from "@/components/AccountMenu";
import { LeaveTreeButton } from "@/app/t/[treeId]/LeaveTreeButton";
import { RenameTreeButton } from "./RenameTreeButton";
import { AllTreesSearch } from "./AllTreesSearch";
import type { SupabaseClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";

type TreeMembershipRow = {
  role: string;
  tree:
    | { id: string; name: string; created_at: string; owner_id: string }
    | { id: string; name: string; created_at: string; owner_id: string }[]
    | null;
};

export default async function TreesPage() {
  const db = await createSupabaseServerClient();
  // getSession() reads the cookie locally (no network). Middleware
  // skips updateSession() for /trees, so we own freshness here:
  // ensureFreshSession only hits the auth server when the token is
  // within 60s of expiry. Normal path: <5ms vs the old ~50-100ms.
  const {
    data: { session },
  } = await db.auth.getSession();
  const user = session?.user ?? null;
  if (!user) redirect("/login?next=/trees");
  await ensureFreshSession(db as unknown as SupabaseClient);

  // Enforce MFA — see lib/auth/mfa-routing-gate.ts. Signed aal2 answers
  // for free; anything else asks Postgres, which is authoritative in a
  // way the session cookie is not.
  // In parallel with the memberships query below, not before it: for an
  // account with no second factor the signed-aal2 shortcut never fires,
  // so this is a real round trip on the page every relative lands on
  // right after signing in.
  const [gate, { data: rows, error }, { data: profile }] = await Promise.all([
    needsMfaChallenge(db as unknown as SupabaseClient, session?.access_token),
    db
      .from("memberships")
      .select("role, added_at, tree:trees!inner(id, name, created_at, owner_id)")
      .eq("user_id", user.id)
      .order("added_at", { ascending: false }),
    db.from("profiles").select("display_name, avatar_path").eq("id", user.id).maybeSingle(),
  ]);

  if (gate.challenge) redirect("/login/mfa?next=/trees");

  const t = await getT();

  const trees = ((rows ?? []) as unknown as TreeMembershipRow[])
    .map((row) => {
      const tree = Array.isArray(row.tree) ? row.tree[0] : row.tree;
      if (!tree) return null;
      const isOwner = row.role === "owner" || tree.owner_id === user.id;
      return {
        id: tree.id,
        name: tree.name,
        created_at: tree.created_at,
        role: isOwner ? "owner" : row.role,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort(
      (a, b) =>
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );

  return (
    <main className="mx-auto max-w-2xl p-6">
      <div className="mb-6 flex items-baseline justify-between">
        <h1 className="text-2xl font-semibold">{t("yourTrees")}</h1>
        <div className="flex items-center gap-3 sm:gap-4">
          <Link
            href="/trees/new"
            className="rounded bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-neutral-800"
          >
            {t("newTree")}
          </Link>
          <Link
            href="/trees/import"
            className="text-sm text-neutral-600 underline hover:text-neutral-900"
          >
            {t("importHzb")}
          </Link>
          <AccountMenu
            email={user.email ?? ""}
            userId={user.id}
            name={profile?.display_name ?? null}
            avatarUrl={memberAvatarUrl(profile?.avatar_path ?? null)}
          />
        </div>
      </div>

      {error ? (
        <p className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {error.message}
        </p>
      ) : null}

      {/* Only worth showing once there is something to search. With a
          single tree it is still useful — it beats opening the tree to
          find out whether someone is in it — but with none it is a box
          that can only ever answer "nobody". */}
      {trees.length > 0 ? <AllTreesSearch /> : null}

      {trees.length > 0 ? (
        <ul className="divide-y divide-neutral-200 rounded border border-neutral-200 bg-white">
          {trees.map((tree) => {
            const role = treeRoleLabel(t, tree.role);
            return (
              <li key={tree.id} className="flex items-stretch gap-2 px-2 py-1">
                <Link
                  href={`/t/${tree.id}`}
                  prefetch={true}
                  className="flex min-w-0 flex-1 items-center justify-between gap-3 rounded px-2 py-2 hover:bg-neutral-50"
                >
                  <span className="min-w-0 truncate font-medium">{tree.name}</span>
                  <span className="flex shrink-0 items-center gap-2">
                    <span className="rounded-md border border-neutral-200 bg-neutral-50 px-2 py-0.5 text-xs font-medium text-neutral-800">
                      {role}
                    </span>
                    <span className="text-xs text-neutral-400">
                      {new Date(tree.created_at).toLocaleDateString()}
                    </span>
                  </span>
                </Link>
                {tree.role === "owner" ? (
                  <div className="flex shrink-0 items-center pr-1">
                    <RenameTreeButton treeId={tree.id} treeName={tree.name} />
                  </div>
                ) : null}
                {tree.role !== "owner" ? (
                  <div className="flex shrink-0 items-center pr-2">
                    <LeaveTreeButton
                      treeId={tree.id}
                      treeName={tree.name}
                      variant="list"
                    />
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="rounded border border-neutral-200 bg-white p-4 text-sm text-neutral-600">
          <p>{t("noTreesYetBefore")}</p>
          <p className="mt-2 text-xs text-neutral-500">
            {t("signedInAsHint", { email: user.email ?? "" })}
          </p>
          <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1">
            <Link
              href="/trees/new"
              className="font-medium text-neutral-900 underline"
            >
              {t("noTreesYetCreate")}
            </Link>
            <span>{t("noTreesYetOrImport")}</span>
            <Link href="/trees/import" className="underline">
              {t("importHzb")}
            </Link>
          </p>
        </div>
      )}
    </main>
  );
}
