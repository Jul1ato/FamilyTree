import Link from "next/link";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getT } from "@/lib/i18n/server";
import { ChangesList } from "./ChangesList";
import { feedHref } from "@/lib/changes/href";
import type { ChangeRow, DeletedPersonState } from "@/lib/changes/types";

const PAGE_SIZE = 50;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Query params are attacker-shaped, and Next hands back `string[]` for a
 * repeated key. Handing either straight to the RPC turns a hand-edited
 * URL into a Postgres 22P02/22007 and a red "couldn't load" box, so a
 * value that isn't the right shape is treated as absent instead.
 */
function firstParam(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

function asUuid(v: string | string[] | undefined): string | null {
  const s = firstParam(v);
  return s && UUID_RE.test(s) ? s : null;
}

function asTimestamp(v: string | string[] | undefined): string | null {
  const s = firstParam(v);
  return s && !Number.isNaN(Date.parse(s)) ? s : null;
}

/**
 * What became of the people this page says were deleted.
 *
 * Every person-delete row used to carry "Find it in the trash →"
 * unconditionally, which is a claim the page never checked. It is wrong
 * in both directions the moment the trash moves on: after the owner
 * purges an entry, and — as happened on 2026-08-05 — when a delete
 * committed but its snapshot never survived, history kept pointing at a
 * trash bin that had nothing in it.
 *
 * Two small `in()` reads over at most PAGE_SIZE ids, both under the
 * caller's own RLS (deletion_audit and persons are member-readable), so
 * this adds no new access. Anything we can't establish falls back to
 * `unknown`, which renders as no hint at all rather than a wrong one.
 */
async function deletedPersonStates(
  db: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  treeId: string,
  rows: ChangeRow[]
): Promise<Record<string, DeletedPersonState>> {
  const ids = [
    ...new Set(
      rows
        .filter(
          (r) => r.entity_type === "person" && r.action === "delete" && r.person_id
        )
        .map((r) => r.person_id as string)
    ),
  ];
  if (ids.length === 0) return {};

  const [{ data: entries, error: entriesErr }, { data: alive, error: aliveErr }] =
    await Promise.all([
      db
        .from("deletion_audit")
        .select("original_person_id")
        .eq("tree_id", treeId)
        .is("restored_at", null)
        .in("original_person_id", ids),
      db.from("persons").select("id").eq("tree_id", treeId).in("id", ids),
    ]);
  if (entriesErr || aliveErr) return {};

  const inTrash = new Set(
    (entries ?? []).map((r) => (r as { original_person_id: string }).original_person_id)
  );
  const inTree = new Set((alive ?? []).map((r) => (r as { id: string }).id));

  return Object.fromEntries(
    ids.map((id) => [
      id,
      inTrash.has(id)
        ? "trash"
        : inTree.has(id)
          ? // Back in the tree: either restored from the trash, or
            // re-created under the same id, which restore does too.
            "restored"
          : "gone",
    ])
  );
}

/**
 * "git log" for the tree.
 *
 * Deliberately NOT wrapped in unstable_cache the way the Trash page is:
 * rows here are written by a database trigger, which has no way to call
 * revalidateTag, so a cached read would go stale the moment anyone
 * edited anything. list_tree_changes is a single indexed keyset query —
 * cheap enough to run per request.
 *
 * The RPC gates on membership itself (raising 42501 for outsiders), so
 * there is no service-role client here for the feed rows. The one
 * membership query below is about the Revert button, not access: the
 * role decides whether a row offers an undo at all. The revert route
 * re-checks it, so this is presentation only.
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

  const person = asUuid(sp.person);
  // The cursor is only meaningful as a pair — the RPC rejects half of
  // one — so a malformed half discards both and starts from the top.
  const beforeRaw = asTimestamp(sp.before);
  const beforeIdRaw = asUuid(sp.beforeId);
  const hasCursor = beforeRaw !== null && beforeIdRaw !== null;

  // Role only decides whether rows offer an undo — the layout has
  // already established that this visitor is a member at all, and the
  // revert route re-checks before it writes anything.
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

  const [{ data, error }, role] = await Promise.all([
    db.rpc("list_tree_changes", {
      p_tree_id: treeId,
      p_person_id: person,
      p_before_created: hasCursor ? beforeRaw : null,
      p_before_id: hasCursor ? beforeIdRaw : null,
      p_limit: PAGE_SIZE,
    }),
    memberRole(),
  ]);

  const rows = (data ?? []) as ChangeRow[];
  const canWrite = role === "owner" || role === "admin" || role === "editor";
  const deletedState = await deletedPersonStates(db, treeId, rows);

  // A short page means we've reached the beginning of history. Only
  // build a cursor when a full page came back.
  const last = rows.length === PAGE_SIZE ? rows[rows.length - 1] : null;
  const olderHref = last
    ? `/t/${treeId}/changes?${new URLSearchParams({
        ...(person ? { person } : {}),
        before: last.created_at,
        beforeId: last.id,
      }).toString()}`
    : null;

  // Filter heading: the person's name comes off the rows themselves,
  // which also covers a person who has since been deleted. On a deep
  // page with no rows there is nothing to read it from, and the heading
  // falls back to the generic title.
  const personName = person
    ? rows.find((r) => r.person_id === person)?.person_name ?? null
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
          href={person ? `/t/${treeId}/tree-v6/${person}` : `/t/${treeId}/tree-v6`}
          className="shrink-0 text-sm text-neutral-500 underline"
        >
          {t("backToTree")}
        </Link>
      </div>

      <p className="mb-6 text-sm text-neutral-500">
        {person ? (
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

      {error ? (
        <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {t("changesLoadFailed")}
        </div>
      ) : (
        <ChangesList
          treeId={treeId}
          rows={rows}
          personId={person}
          isFirstPage={!hasCursor}
          canWrite={canWrite}
          deletedState={deletedState}
        />
      )}

      {(olderHref || hasCursor) && !error ? (
        <div className="mt-4 flex items-center justify-center gap-4 text-xs">
          {hasCursor ? (
            <Link
              href={feedHref(treeId, person)}
              className="rounded-md border border-neutral-200 bg-white px-3 py-1.5 font-medium text-neutral-700 transition-colors hover:border-neutral-400 hover:bg-neutral-50"
            >
              ↑ {t("changesBackToLatest")}
            </Link>
          ) : null}
          {olderHref ? (
            <Link
              href={olderHref}
              className="rounded-md border border-neutral-200 bg-white px-3 py-1.5 font-medium text-neutral-700 transition-colors hover:border-neutral-400 hover:bg-neutral-50"
            >
              {t("changesOlder")} ↓
            </Link>
          ) : null}
        </div>
      ) : null}
    </main>
  );
}
