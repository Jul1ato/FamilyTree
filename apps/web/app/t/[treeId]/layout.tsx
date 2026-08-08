import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { unstable_cache } from "next/cache";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureFreshSession } from "@/lib/supabase/ensure-session";
import { needsMfaChallenge } from "@/lib/auth/mfa-routing-gate";
import type { SupabaseClient } from "@supabase/supabase-js";
import { serviceSupabase } from "@/lib/supabase/service";
import { isTreeMember } from "@/lib/auth/member-gate";
import { getT } from "@/lib/i18n/server";
import { treeRoleLabel } from "@/lib/i18n/role-label";
import { canManageMembers } from "@/lib/auth/member-perms";
import { AccountMenu } from "@/components/AccountMenu";
import { RequestAccessButton } from "./RequestAccessButton";

// Tree row + trash count rarely change per tab click but were re-queried
// on every intra-tree navigation. Both are cached through the Next.js
// data cache under the tree's tag, invalidated by rename flows (existing
// `tree:{id}` tag) and by soft-delete / restore (`trash:{id}` tag).
// Membership role is deliberately NOT cached: per-user keys create a
// security boundary — a revoked user could keep seeing owner UI until
// the cache TTL — and the lookup is already <5ms.
//
// Both helpers are self-gating: they verify the caller's membership
// (isTreeMember, invalidated by the `members:{id}` tag) before the
// service-role read, independent of the layout's own RLS-backed check.
async function cachedTreeRow(treeId: string, userId: string) {
  if (!(await isTreeMember(treeId, userId))) return null;
  return unstable_cache(
    async () => {
      const sv = serviceSupabase();
      const { data } = await sv
        .from("trees")
        .select("id, name, owner_id")
        .eq("id", treeId)
        .maybeSingle();
      return data as { id: string; name: string; owner_id: string } | null;
    },
    [`tree-meta:${treeId}`],
    { tags: [`tree:${treeId}`] }
  )();
}

async function cachedTrashCount(treeId: string, userId: string) {
  if (!(await isTreeMember(treeId, userId))) return 0;
  return unstable_cache(
    async () => {
      const sv = serviceSupabase();
      const { count } = await sv
        .from("deletion_audit")
        .select("*", { count: "exact", head: true })
        .eq("tree_id", treeId)
        .is("restored_at", null);
      return count ?? 0;
    },
    [`trash-count:${treeId}`],
    { tags: [`trash:${treeId}`] }
  )();
}

// Rendering is implicitly dynamic (we read cookies via getSession),
// so we don't need force-dynamic. Removing it lets Next.js prefetch
// the loading skeleton for this segment when users hover an in-tree
// link, making tab switches feel instant.

export default async function TreeLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ treeId: string }>;
}) {
  const { treeId } = await params;
  const t = await getT();

  const db = await createSupabaseServerClient();
  // Middleware skips updateSession() for /t/* paths (see
  // lib/supabase/middleware.ts AUTH_REFRESH_SKIP). We own session
  // freshness here: getSession() reads the cookie locally (no network),
  // then ensureFreshSession() triggers a refresh only when the token
  // is within 60s of expiry. Happy path: <5ms. Expired path: one
  // auth.getUser() round-trip — the same cost we used to pay per click
  // via middleware, but now amortized to near-zero on fresh tokens.
  const {
    data: { session },
  } = await db.auth.getSession();
  const user = session?.user ?? null;
  if (!user) redirect(`/login?next=/t/${treeId}`);
  await ensureFreshSession(db as unknown as SupabaseClient);

  // Membership is the only per-user query and also our tenant gate:
  // if the user isn't a member, RLS returns no row and we 404. We do
  // it first (and uncached) so a revoked user can never hit the
  // cached tree-row / trash-count paths.
  //
  // The MFA routing check runs alongside it — see lib/auth/
  // mfa-routing-gate.ts for why it asks Postgres rather than the cookie
  // (a cookie holder could otherwise edit their own factor list away and
  // skip this) and why that is still cheap (a signed aal2 claim answers
  // for free; otherwise one DB round trip in parallel with this query,
  // not a serial GoTrue call).
  const [gate, { data: membership }] = await Promise.all([
    needsMfaChallenge(db as unknown as SupabaseClient, session?.access_token),
    db
      .from("memberships")
      .select("role")
      .eq("tree_id", treeId)
      .eq("user_id", user.id)
      .maybeSingle(),
  ]);

  if (gate.challenge) {
    redirect(`/login/mfa?next=${encodeURIComponent(`/t/${treeId}`)}`);
  }

  if (!membership) notFound();

  // Drives the "Request edit access" button in the header. Only queried
  // for viewers — owners/editors don't see the button and don't pay for
  // the lookup. Not cached: state must flip immediately after the action.
  let hasPendingAccessRequest = false;
  if (membership.role === "viewer") {
    const { data: pendingReq } = await db
      .from("access_requests")
      .select("id")
      .eq("tree_id", treeId)
      .eq("requester_id", user.id)
      .eq("status", "pending")
      .maybeSingle();
    hasPendingAccessRequest = !!pendingReq;
  }

  // Tree row + trash count come from the Next.js data cache. Both are
  // scoped to the tree, tagged, and invalidated by the relevant
  // mutation paths (rename → tree:{id}, delete/restore → trash:{id}).
  const [tree, trashCount] = await Promise.all([
    cachedTreeRow(treeId, user.id),
    cachedTrashCount(treeId, user.id),
  ]);

  if (!tree) notFound();

  const isTreeOwner =
    membership.role === "owner" || tree.owner_id === user.id;
  const displayRole = isTreeOwner ? "owner" : membership.role;
  const roleLabel = treeRoleLabel(t, displayRole);

  // h-dvh + a scrolling children pane, rather than min-h-screen: the
  // tree pages used to size themselves with `position: fixed` and a
  // hardcoded `top-[50px]`, which is a guess at this header's height.
  // The guess is wrong whenever the header wraps (narrow window, long
  // tree name, owner-only links), and a fixed element that starts too
  // high simply paints over the header — that is the "header disappears"
  // report. Owning the height here means the header is a flex row that
  // can be any height it likes and the page below always starts exactly
  // under it.
  return (
    <div className="flex h-dvh flex-col print:h-auto">
      {/* print:hidden — the print page lives under this layout so it
          inherits the membership gate, and app chrome on a sheet of paper
          is just ink. */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-neutral-200 bg-white px-4 py-3 print:hidden">
        <div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-3">
          <Link
            href="/trees"
            prefetch={true}
            className="shrink-0 text-sm text-neutral-500 hover:text-neutral-900"
          >
            {t("navBackToTrees")}
          </Link>
          <h1 className="truncate text-base font-semibold">{tree.name}</h1>
          <span
            className="inline-flex items-center rounded-md border border-neutral-200 bg-neutral-50 px-2 py-0.5 text-xs font-medium text-neutral-800"
            title={t("yourRole")}
          >
            {t("yourRoleBadge", { role: roleLabel })}
          </span>
          {membership.role === "viewer" ? (
            <RequestAccessButton
              treeId={treeId}
              initialPending={hasPendingAccessRequest}
            />
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-500 sm:gap-3">
          {canManageMembers(displayRole) ? (
            <Link
              href={`/t/${treeId}/members`}
              className="rounded-md border border-neutral-300 bg-white px-2.5 py-1 font-medium text-neutral-800 hover:border-neutral-400 hover:bg-neutral-50"
              prefetch={true}
            >
              {t("navMembersInvite")}
            </Link>
          ) : null}
          {membership.role === "owner" || membership.role === "admin" || isTreeOwner ? (
            <Link
              href={`/t/${treeId}/settings/privacy`}
              className="hover:text-neutral-900"
              prefetch={true}
            >
              {t("navPrivacy")}
            </Link>
          ) : null}
          {membership.role === "owner" || membership.role === "admin" || isTreeOwner ? (
            <Link
              href={`/t/${treeId}/settings/export`}
              className="hover:text-neutral-900"
              prefetch={true}
            >
              {t("navExport")}
            </Link>
          ) : null}
          {membership.role === "owner" || membership.role === "admin" || isTreeOwner ? (
            <Link
              href={`/t/${treeId}/settings/emails`}
              className="hover:text-neutral-900"
              prefetch={true}
            >
              {t("navEmails")}
            </Link>
          ) : null}
          {membership.role === "owner" || membership.role === "admin" || isTreeOwner ? (
            <Link
              href={`/t/${treeId}/settings/ai`}
              className="hover:text-neutral-900"
              prefetch={true}
            >
              {t("navAi")}
            </Link>
          ) : null}
          {/* Editors and up only — the page 404s for a viewer, and a link
              that leads to a 404 is a worse answer than no link. */}
          {membership.role !== "viewer" ? (
            <Link
              href={`/t/${treeId}/records`}
              className="hover:text-neutral-900"
              prefetch={true}
            >
              {t("navRecords")}
            </Link>
          ) : null}
          <Link
            href={`/t/${treeId}/health`}
            className="hover:text-neutral-900"
            prefetch={true}
          >
            {t("navHealth")}
          </Link>
          {/* No prefetch={true} here, unlike its neighbours: this page
              is deliberately uncached and runs list_tree_changes per
              request, and the link sits in the viewport on every page
              in the tree — a full RSC prefetch would fire that query on
              essentially every page view. The default still prefetches
              as far as loading.tsx. */}
          <Link href={`/t/${treeId}/changes`} className="hover:text-neutral-900">
            {t("navChanges")}
          </Link>
          <Link
            href={`/t/${treeId}/trash`}
            className="hover:text-neutral-900"
            prefetch={true}
          >
            {t("navTrash")}{trashCount ? ` (${trashCount})` : ""}
          </Link>
          <AccountMenu
            email={user.email ?? ""}
            role={roleLabel}
            treeName={tree.name}
          />
        </div>
      </header>
      {/* min-h-0 so a tall child can't stretch the flex item past the
          viewport; overflow-y-auto so ordinary pages (settings, members,
          changes…) scroll here instead of scrolling the document, which
          keeps the header on screen. Full-bleed pages like the tree
          canvas fill this box exactly and never scroll it.

          print:overflow-visible — paper has no scrollbar. A chart taller
          than the window would otherwise print as its first screenful
          and nothing else, which looks like a complete page. */}
      <div className="min-h-0 flex-1 overflow-y-auto print:overflow-visible">
        {children}
      </div>
    </div>
  );
}
