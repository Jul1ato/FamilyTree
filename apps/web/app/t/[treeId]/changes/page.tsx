import Link from "next/link";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getT } from "@/lib/i18n/server";
import { ChangesFeed } from "./ChangesFeed";
import { HeaderStats } from "./HeaderStats";
import { deletedPersonStates } from "@/lib/changes/deleted-state";
import { personAvatarUrls } from "@/lib/changes/person-avatars";
import {
  entityKindsFor,
  filterKey,
  parseChangesSearchParams,
  rangeSince,
} from "@/lib/changes/filters";
import { CHANGES_PAGE_SIZE } from "@/lib/changes/types";
import type { ChangeActorRow, ChangeRow } from "@/lib/changes/types";

/**
 * "git log" for the tree.
 *
 * Deliberately NOT wrapped in unstable_cache the way the Trash page is:
 * rows here are written by a database trigger, which has no way to call
 * revalidateTag, so a cached read would go stale the moment anyone
 * edited anything. list_tree_changes is a single indexed keyset query —
 * cheap enough to run per request, filters and all.
 *
 * The RPC gates on membership itself (raising 42501 for outsiders), so
 * there is no service-role client here for the feed rows. The one
 * membership query below is about the Revert button and the medical
 * category chip, not access: the role decides what a row or a filter
 * offers, and both are re-checked server-side regardless (the revert
 * route re-checks the role; the RPC re-checks can_manage_privacy).
 */
export default async function ChangesPage({
  params,
  searchParams,
}: {
  params: Promise<{ treeId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { treeId } = await params;
  const sp = await searchParams;
  const t = await getT();
  const db = await createSupabaseServerClient();

  const filter = parseChangesSearchParams(sp);
  // Resolved ONCE, here, and forwarded as a raw instant from then on —
  // same doctrine as the pagination cursor. Recomputing "last 24 hours"
  // from `range` on every load-more click would let the window creep
  // forward a few seconds each page, so `since` is what actually
  // travels, never `range` itself.
  const since = filter.range ? rangeSince(filter.range, new Date()) : null;

  async function memberRole(): Promise<string | null> {
    const {
      data: { session },
    } = await db.auth.getSession();
    if (!session) return null;
    const { data } = await db
      .from("memberships")
      .select("role")
      .eq("tree_id", treeId)
      .eq("user_id", session.user.id)
      .maybeSingle();
    return (data as { role?: string } | null)?.role ?? null;
  }

  const [{ data, error }, { data: actorData, error: actorError }, role] = await Promise.all([
    db.rpc("list_tree_changes", {
      p_tree_id: treeId,
      p_person_id: filter.person,
      p_before_created: null,
      p_before_id: null,
      p_limit: CHANGES_PAGE_SIZE,
      p_actor: filter.actor,
      p_kinds: entityKindsFor(filter.category),
      p_from: since,
      p_q: filter.q,
    }),
    db.rpc("list_tree_change_actors", { p_tree_id: treeId }),
    memberRole(),
  ]);

  const rows = (data ?? []) as ChangeRow[];
  const actors = (actorData ?? []) as ChangeActorRow[];
  const canWrite = role === "owner" || role === "admin" || role === "editor";
  const canSeeMedical = role === "owner" || role === "admin";

  const [deletedState, avatarUrls] = await Promise.all([
    deletedPersonStates(db, treeId, rows),
    personAvatarUrls(db, treeId, rows),
  ]);

  // Filter heading: the person's name comes off the rows themselves,
  // which also covers a person who has since been deleted. On a deep
  // page with no rows there is nothing to read it from, and the heading
  // falls back to the generic title.
  const personName = filter.person
    ? rows.find((r) => r.person_id === filter.person)?.person_name ?? null
    : null;

  return (
    <main className="mx-auto max-w-3xl p-6">
      <div className="mb-1 flex items-baseline justify-between gap-4">
        <h2 className="text-xl font-semibold">
          {personName
            ? t("changesForPerson", { name: personName })
            : t("changesTitle")}
        </h2>
        <Link
          href={filter.person ? `/t/${treeId}/tree-v6/${filter.person}` : `/t/${treeId}/tree-v6`}
          className="shrink-0 text-sm text-neutral-500 underline"
        >
          {t("backToTree")}
        </Link>
      </div>

      <p className="mb-4 text-sm text-neutral-500">
        {filter.person ? (
          <Link
            href={`/t/${treeId}/changes`}
            className="text-neutral-600 underline underline-offset-2 hover:text-neutral-900"
          >
            {t("changesShowAll")}
          </Link>
        ) : (
          t("changesIntro")
        )}
      </p>

      {actorError ? null : <HeaderStats actors={actors} />}

      {error ? (
        <div className="mt-4 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {t("changesLoadFailed")}
        </div>
      ) : (
        <ChangesFeed
          key={filterKey(filter)}
          treeId={treeId}
          filter={filter}
          since={since}
          canWrite={canWrite}
          canSeeMedical={canSeeMedical}
          initialRows={rows}
          initialDeletedState={deletedState}
          initialAvatarUrls={avatarUrls}
          actors={actors}
        />
      )}
    </main>
  );
}
