"use client";

import Link from "next/link";
import { useT } from "@/lib/i18n/context";
import { ChangesList } from "../../changes/ChangesList";
import { CHANGES_PAGE_SIZE } from "@/lib/changes/types";
import type { ChangeRow, DeletedPersonState } from "@/lib/changes/types";

/**
 * This member's recent changes, rendered by the History feed's own list.
 *
 * Reusing ChangesList rather than writing a second renderer is the whole
 * point: it already turns a row into a sentence, folds bursts of rapid
 * edits, resolves person avatars, links deleted people to the trash, and
 * — most importantly — was built against rows that have already passed
 * the RPC's privacy gates. A parallel implementation here would be a
 * second place for those rules to drift out of.
 *
 * `activeActor` is this member, which suppresses the redundant "only
 * edits by X" link on every row: the reader is already looking at
 * exactly that.
 */
export function MemberActivityFeed({
  treeId,
  userId,
  rows,
  deletedState,
  avatarUrls,
}: {
  treeId: string;
  userId: string;
  rows: ChangeRow[];
  deletedState: Record<string, DeletedPersonState>;
  avatarUrls: Record<string, string | null>;
}) {
  const t = useT();

  return (
    <section>
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className="text-sm font-semibold text-neutral-900">
          {t("profileRecentTitle")}
        </h3>
        {/* Paging lives in History, which already has the cursor, the
            filters and the load-more button. A profile shows the latest
            page and hands off rather than growing a second pager. */}
        {rows.length === CHANGES_PAGE_SIZE ? (
          <Link
            href={`/t/${treeId}/changes?actor=${userId}`}
            className="text-xs text-neutral-500 underline underline-offset-2 hover:text-neutral-800"
          >
            {t("profileSeeAllActivity")} →
          </Link>
        ) : null}
      </div>

      <ChangesList
        treeId={treeId}
        rows={rows}
        personId={null}
        activeActor={userId}
        canWrite={false}
        deletedState={deletedState}
        avatarUrls={avatarUrls}
        hasActiveFilters={false}
        stickyOffset={0}
      />
    </section>
  );
}
