"use client";

import { HistoryNotes } from "@/components/collaboration/HistoryNotes";
import {
  HistoryCollaboration,
  ChangeCollaboration,
  useHistorySummaries,
} from "@/components/collaboration/HistoryCollaboration";
import {
  useCollaboration,
  useCollaborationLabels,
} from "@/components/collaboration/Provider";
import { Fragment, useState, type ReactNode } from "react";
import Link from "next/link";
import { useLocale, useT } from "@/lib/i18n/context";
import {
  readableDiff,
  relationKindLabel,
  EMPTY_VALUE,
} from "@/lib/changes/field-labels";
import {
  actorName,
  sentenceLabel,
  sentenceTemplate,
} from "@/lib/changes/sentence";
import { revertibleKeys } from "@/lib/changes/revert";
import { groupBursts } from "@/lib/changes/bursts";
import type { ChangeBurst, ChangeFeedItem } from "@/lib/changes/bursts";
import {
  dayHeading,
  groupByDay,
  relativeTime,
  useLocalTime,
} from "@/lib/changes/time";
import type { ChangeRow, DeletedPersonState } from "@/lib/changes/types";
import { RevertButton } from "./RevertButton";

export function ChangesList(props: Parameters<typeof ChangesListContent>[0]) {
  return (
    <HistoryCollaboration treeId={props.treeId} rows={props.rows}>
      <ChangesListContent {...props} />
    </HistoryCollaboration>
  );
}
function ChangesListContent({
  treeId,
  rows,
  personId,
  activeActor,
  canWrite,
  deletedState,
  avatarUrls,
  hasActiveFilters,
  stickyOffset = 0,
}: {
  treeId: string;
  rows: ChangeRow[];
  /** Set when the feed is filtered to one person's history. */
  personId: string | null;
  /** Set when the feed is filtered to one member's edits. */
  activeActor: string | null;
  /** Owner/admin/editor — decides whether rows offer a Revert button. */
  canWrite: boolean;
  /**
   * Where each deleted person actually is now, keyed by person id. The
   * delete rows used to promise the trash without ever looking; this is
   * the looking.
   */
  deletedState: Record<string, DeletedPersonState>;
  /** Avatar image URL per person id, where one exists. */
  avatarUrls: Record<string, string | null>;
  /** Any filter besides the plain unfiltered feed is active. */
  hasActiveFilters: boolean;
  /**
   * Height of the sticky filter bar above, so a day heading pins
   * directly under it instead of behind it — they share the tree
   * layout's scroll pane and the bar sits on the higher z-index.
   */
  stickyOffset?: number;
}) {
  const t = useT();
  const { locale } = useLocale();
  const local = useLocalTime();
  const enabled = useCollaboration();
  const collaborationText = useCollaborationLabels();
  const summaries = useHistorySummaries();

  if (rows.length === 0) {
    if (hasActiveFilters) {
      return (
        <div className="rounded-md border border-dashed border-neutral-300 bg-white p-6 text-center text-[13px] text-neutral-500">
          <p>{t("changesNoResults")}</p>
          <Link
            href={`/t/${treeId}/changes`}
            className="mt-2 inline-block underline underline-offset-2 hover:text-neutral-800"
          >
            {t("changesClearFilters")}
          </Link>
        </div>
      );
    }
    return (
      <div className="rounded-md border border-neutral-200 bg-white p-6 text-sm text-neutral-600">
        {personId ? t("changesEmptyPerson") : t("changesEmpty")}
      </div>
    );
  }

  const summaryByChange = new Map(summaries.map((s) => [s.changeId, s]));
  const byDiscussion = new Map<string, ChangeRow[]>();
  for (const row of rows) {
    const summary = summaryByChange.get(row.id);
    if (summary) {
      const group = byDiscussion.get(summary.discussionId) ?? [];
      group.push(row);
      byDiscussion.set(summary.discussionId, group);
    }
  }
  const protectedIds = new Set(
    summaries
      .filter(
        (s) =>
          s.explanation ||
          s.replyCount ||
          (byDiscussion.get(s.discussionId)?.length ?? 0) > 1,
      )
      .map((s) => s.changeId),
  );
  type DisplayItem =
    | ChangeFeedItem
    | { kind: "discussion"; id: string; rows: ChangeRow[] };
  const emitted = new Set<string>();
  const items: DisplayItem[] = [];
  for (const item of groupBursts(rows, enabled ? protectedIds : undefined)) {
    const summary =
      item.kind === "single" ? summaryByChange.get(item.row.id) : undefined;
    const grouped = summary
      ? byDiscussion.get(summary.discussionId)
      : undefined;
    if (summary && grouped && grouped.length > 1) {
      if (!emitted.has(summary.discussionId)) {
        items.push({
          kind: "discussion",
          id: summary.discussionId,
          rows: grouped,
        });
        emitted.add(summary.discussionId);
      }
    } else items.push(item);
  }
  const groups = groupByDay(
    items,
    (item) =>
      item.kind === "discussion"
        ? item.rows[0].created_at
        : item.kind === "single"
          ? item.row.created_at
          : item.leader.created_at,
    local,
  );

  return (
    <div className="space-y-6">
      {groups.map((group) => (
        <section key={group.key} aria-labelledby={`day-${group.key}`}>
          <h3
            id={`day-${group.key}`}
            style={{ top: stickyOffset }}
            className="sticky z-10 -mx-6 mb-2 bg-neutral-50 px-6 py-2 text-xs font-semibold uppercase tracking-wide text-neutral-500"
            // "Today" / "Yesterday" are relative to the clock, so the
            // server's wording can differ from the browser's around
            // midnight. The grouping itself matches on both passes.
            suppressHydrationWarning
          >
            {dayHeading(group.key, local, locale, t)}
          </h3>

          <ul className="overflow-hidden rounded-md border border-neutral-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
            {group.rows.map((item) =>
              item.kind === "discussion" ? (
                <li key={item.id} className="border-b border-neutral-100 p-4">
                  <details>
                    <summary className="cursor-pointer text-sm font-medium">
                      {collaborationText.changes} ({item.rows.length})
                    </summary>
                    <Link
                      className="my-2 inline-block text-xs underline"
                      href={`/t/${treeId}/discussions/${item.id}`}
                    >
                      {collaborationText.viewConversation}
                    </Link>
                    <ul>
                      {item.rows.map((row) => (
                        <Item
                          key={row.id}
                          item={{ kind: "single", row }}
                          treeId={treeId}
                          personId={personId}
                          activeActor={activeActor}
                          canWrite={canWrite}
                          deletedState={deletedState}
                          avatarUrls={avatarUrls}
                        />
                      ))}
                    </ul>
                  </details>
                  {summaryByChange.get(item.rows[0].id) && (
                    <div className="mt-3">
                      <HistoryNotes
                        treeId={treeId}
                        summary={summaryByChange.get(item.rows[0].id)!}
                      />
                    </div>
                  )}
                </li>
              ) : (
                <Item
                  key={item.kind === "single" ? item.row.id : item.leader.id}
                  item={item}
                  treeId={treeId}
                  personId={personId}
                  activeActor={activeActor}
                  canWrite={canWrite}
                  deletedState={deletedState}
                  avatarUrls={avatarUrls}
                />
              ),
            )}
          </ul>
        </section>
      ))}
    </div>
  );
}

function Item({
  item,
  treeId,
  personId,
  activeActor,
  canWrite,
  deletedState,
  avatarUrls,
}: {
  item: ChangeFeedItem;
  treeId: string;
  personId: string | null;
  activeActor: string | null;
  canWrite: boolean;
  deletedState: Record<string, DeletedPersonState>;
  avatarUrls: Record<string, string | null>;
}) {
  if (item.kind === "single") {
    return (
      <Row
        row={item.row}
        treeId={treeId}
        canWrite={canWrite}
        deletedState={
          item.row.person_id ? deletedState[item.row.person_id] : undefined
        }
        avatarUrl={
          item.row.person_id ? (avatarUrls[item.row.person_id] ?? null) : null
        }
        personId={personId}
        activeActor={activeActor}
      />
    );
  }
  return (
    <BurstRow
      burst={item}
      treeId={treeId}
      canWrite={canWrite}
      deletedState={deletedState}
      avatarUrls={avatarUrls}
      personId={personId}
      activeActor={activeActor}
    />
  );
}

// ─── One row ────────────────────────────────────────────────────────

function Row({
  row,
  treeId,
  canWrite,
  deletedState,
  avatarUrl,
  personId,
  activeActor,
  indent,
}: {
  row: ChangeRow;
  treeId: string;
  canWrite: boolean;
  deletedState?: DeletedPersonState;
  avatarUrl: string | null;
  personId: string | null;
  activeActor: string | null;
  indent?: boolean;
}) {
  return (
    <li
      id={`change-${row.id}`}
      className={`flex gap-3 border-b border-neutral-100 px-4 py-3 last:border-b-0 ${
        indent ? "bg-neutral-50/60 pl-8" : ""
      }`}
    >
      <ActorAvatar row={row} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <p className="min-w-0 break-words text-sm text-neutral-800">
            <Sentence row={row} treeId={treeId} avatarUrl={avatarUrl} />
          </p>
          <Timestamp iso={row.created_at} />
        </div>
        <Details row={row} treeId={treeId} deletedState={deletedState} />
        <RowActions row={row} treeId={treeId} canWrite={canWrite} />
        <ChangeCollaboration treeId={treeId} row={row} />
        <QuickFilters
          row={row}
          treeId={treeId}
          personId={personId}
          activeActor={activeActor}
        />
      </div>
    </li>
  );
}

// ─── A collapsed burst ────────────────────────────────────────────────

/**
 * A run of small edits, folded to one line. Expanding never replaces
 * the collapsed line with a partial view — it lists every row in the
 * burst, leader included, each fully functional (its own Revert, its
 * own quick filters). The redundancy of seeing the leader's sentence
 * twice is the price of never making an edit unreachable.
 */
function BurstRow({
  burst,
  treeId,
  canWrite,
  deletedState,
  avatarUrls,
  personId,
  activeActor,
}: {
  burst: ChangeBurst;
  treeId: string;
  canWrite: boolean;
  deletedState: Record<string, DeletedPersonState>;
  avatarUrls: Record<string, string | null>;
  personId: string | null;
  activeActor: string | null;
}) {
  const t = useT();
  const [expanded, setExpanded] = useState(false);
  const earlierCount = burst.rows.length - 1;
  // Same shape as a real row, so Details/readableDiff need not know a
  // burst exists — only `changes` differs, folded across the run.
  const displayRow: ChangeRow = { ...burst.leader, changes: burst.changes };
  const leaderAvatar = burst.leader.person_id
    ? (avatarUrls[burst.leader.person_id] ?? null)
    : null;

  return (
    <>
      <li className="flex gap-3 border-b border-neutral-100 px-4 py-3 last:border-b-0">
        <ActorAvatar row={burst.leader} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <p className="min-w-0 break-words text-sm text-neutral-800">
              <Sentence
                row={burst.leader}
                treeId={treeId}
                avatarUrl={leaderAvatar}
              />
            </p>
            <Timestamp iso={burst.leader.created_at} />
          </div>
          <Details
            row={displayRow}
            treeId={treeId}
            deletedState={
              burst.leader.person_id
                ? deletedState[burst.leader.person_id]
                : undefined
            }
          />
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            className="mt-1.5 text-xs text-neutral-500 underline underline-offset-2 hover:text-neutral-800"
          >
            {expanded
              ? t("changesBurstHide")
              : t("changesBurstShow", { count: earlierCount })}
          </button>
        </div>
      </li>
      {expanded
        ? [...burst.rows]
            .reverse()
            .map((row) => (
              <Row
                key={row.id}
                row={row}
                treeId={treeId}
                canWrite={canWrite}
                deletedState={
                  row.person_id ? deletedState[row.person_id] : undefined
                }
                avatarUrl={
                  row.person_id ? (avatarUrls[row.person_id] ?? null) : null
                }
                personId={personId}
                activeActor={activeActor}
                indent
              />
            ))
        : null}
    </>
  );
}

// ─── Sentence ─────────────────────────────────────────────────────────

function Sentence({
  row,
  treeId,
  avatarUrl,
}: {
  row: ChangeRow;
  treeId: string;
  avatarUrl: string | null;
}) {
  const t = useT();

  // The actor's name is the way into their profile — the same "click a
  // person to see what they've done" move the rest of the app now has.
  // A row whose actor is a deleted account has no id and no profile to
  // reach, so it stays plain text rather than becoming a dead link.
  const actor = row.actor_id ? (
    <Link
      href={`/t/${treeId}/members/${row.actor_id}`}
      className="font-medium text-neutral-900 underline decoration-neutral-300 underline-offset-2 hover:decoration-neutral-800"
    >
      {actorName(row, t)}
    </Link>
  ) : (
    <span className="font-medium text-neutral-900">{actorName(row, t)}</span>
  );

  const person = (
    <PersonRef row={row} treeId={treeId} which="person" avatarUrl={avatarUrl} />
  );
  const related = (
    <PersonRef row={row} treeId={treeId} which="related" avatarUrl={null} />
  );
  // Kept capitalised: it lands inside parentheses ("a life event
  // (Baptism)"), which sidesteps the article problem entirely — "a
  // alias event" and "a event event" were both reachable before.
  const label = sentenceLabel(row, t);

  const template = sentenceTemplate(row, t);
  return <>{fill(template, { actor, person, related, label })}</>;
}

/**
 * Substitute React nodes into a translated sentence. Splitting on the
 * tokens rather than concatenating fragments is what lets Dutch put the
 * verb at the end ("{actor} heeft {person} toegevoegd") without the
 * component knowing anything about word order.
 */
function fill(template: string, nodes: Record<string, ReactNode>): ReactNode[] {
  return template.split(/(\{\w+\})/g).map((part, i) => {
    const token = /^\{(\w+)\}$/.exec(part)?.[1];
    if (token && token in nodes) {
      return <Fragment key={i}>{nodes[token]}</Fragment>;
    }
    return part ? <Fragment key={i}>{part}</Fragment> : null;
  });
}

function PersonRef({
  row,
  treeId,
  which,
  avatarUrl,
}: {
  row: ChangeRow;
  treeId: string;
  which: "person" | "related";
  /** Only ever shown for `which === "person"` — the sentence's subject. */
  avatarUrl: string | null;
}) {
  const t = useT();
  const [broken, setBroken] = useState(false);
  const id = which === "person" ? row.person_id : row.related_person_id;
  const name = which === "person" ? row.person_name : row.related_person_name;
  const text = name || t("unnamed");

  // A person the log says was just deleted has no page to link to.
  const deleted =
    which === "person" &&
    row.entity_type === "person" &&
    row.action === "delete";

  const avatar =
    which === "person" && avatarUrl && !broken ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={avatarUrl}
        alt=""
        aria-hidden
        onError={() => setBroken(true)}
        className="mr-1 inline-block h-4 w-4 shrink-0 rounded-full object-cover align-[-3px]"
      />
    ) : null;

  if (!id || deleted) {
    return (
      <span className="font-medium text-neutral-900">
        {avatar}
        {text}
      </span>
    );
  }
  return (
    <Link
      href={`/t/${treeId}/tree-v6/${id}`}
      className="font-medium text-neutral-900 underline decoration-neutral-300 underline-offset-2 hover:decoration-neutral-800"
    >
      {avatar}
      {text}
    </Link>
  );
}

// ─── Detail block under the sentence ──────────────────────────────────

function Details({
  row,
  treeId,
  deletedState,
}: {
  row: ChangeRow;
  treeId: string;
  deletedState?: DeletedPersonState;
}) {
  const t = useT();

  if (row.is_sensitive) {
    return (
      <p className="mt-1 text-xs italic text-neutral-500">
        {t("changesMedicalRedacted")}
      </p>
    );
  }

  if (row.entity_type === "person" && row.action === "delete") {
    // Only a trash entry that is actually there earns a link to it.
    // "restored" and "gone" get plain text, and an unknown state gets
    // nothing — silence beats a promise the trash can't keep.
    if (deletedState === "trash") {
      return (
        <Link
          href={`/t/${treeId}/trash`}
          className="mt-1 inline-block text-xs text-neutral-500 underline underline-offset-2 hover:text-neutral-800"
        >
          {t("changesDeletedRestoreHint")} <span aria-hidden>→</span>
        </Link>
      );
    }
    if (deletedState === "restored") {
      // The id is only in `deletedState` at all because a `persons` read
      // under the caller's own RLS returned it, so this link cannot
      // point somewhere they may not go.
      return row.person_id ? (
        <Link
          href={`/t/${treeId}/tree-v6/${row.person_id}`}
          className="mt-1 inline-block text-xs text-neutral-500 underline underline-offset-2 hover:text-neutral-800"
        >
          {t("changesDeletedRestored")} <span aria-hidden>→</span>
        </Link>
      ) : (
        <p className="mt-1 text-xs text-neutral-500">
          {t("changesDeletedRestored")}
        </p>
      );
    }
    if (deletedState === "gone") {
      return (
        <p className="mt-1 text-xs text-neutral-500">
          {t("changesDeletedPermanently")}
        </p>
      );
    }
    return null;
  }

  if (row.entity_type === "tree" && row.action === "import") {
    const c = row.changes as { persons?: number; relations?: number } | null;
    if (!c) return null;
    return (
      <p className="mt-1 text-xs text-neutral-500">
        {t("changesImportSummary", {
          persons: c.persons ?? 0,
          relations: c.relations ?? 0,
        })}
      </p>
    );
  }

  if (row.entity_type === "record_hint") {
    // The diff shape here ({decision, eventtype, ...}) is a decision
    // snapshot, not a before/after pair — readableDiff would render it
    // as junk rows ("decision: — → accepted"). The one useful thing in
    // it is the link back to the record itself.
    const c = row.changes as { url?: string } | null;
    if (!c?.url) return null;
    return (
      <a
        href={c.url}
        target="_blank"
        rel="noopener noreferrer"
        className="mt-1 inline-block text-xs text-neutral-500 underline underline-offset-2 hover:text-neutral-800"
      >
        {t("changesHintViewRecord")} <span aria-hidden>↗</span>
      </a>
    );
  }

  const kindChip =
    row.entity_type === "relation"
      ? relationKindLabel(row.entity_label, t)
      : null;

  const diff = readableDiff(row.changes, t, row.entity_type);
  if (diff.length === 0 && !kindChip) return null;

  // On a creation every field is "— → value" by definition, and the
  // sentence above already says something was added. Showing just the
  // value halves the ink for the same information.
  const isNew = row.action === "insert";

  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1">
      {kindChip ? (
        <span className="rounded border border-neutral-200 bg-neutral-50 px-1.5 py-0.5 text-[11px] font-medium text-neutral-600">
          {kindChip}
        </span>
      ) : null}
      {diff.map((d) => (
        <span
          key={d.field}
          className="min-w-0 break-words text-xs text-neutral-600"
        >
          <span className="text-neutral-500">{d.label}:</span>{" "}
          {d.markerOnly ? (
            <span className="italic text-neutral-500">
              {t("changesNotesEdited")}
            </span>
          ) : isNew ? (
            <span className="font-medium text-neutral-800">{d.to}</span>
          ) : (
            <>
              {d.from !== EMPTY_VALUE ? (
                <span className="text-neutral-500 line-through decoration-neutral-400">
                  {d.from}
                </span>
              ) : (
                <span className="text-neutral-500">{EMPTY_VALUE}</span>
              )}
              {/* The arrow carries the direction of the change; without
                  a spoken equivalent a screen reader just hears two
                  values in a row. */}
              <span className="mx-1 text-neutral-500" aria-hidden>
                →
              </span>
              <span className="sr-only">{t("changesChangedTo")}</span>
              <span className="font-medium text-neutral-800">{d.to}</span>
            </>
          )}
        </span>
      ))}
    </div>
  );
}

// ─── Row actions ──────────────────────────────────────────────────────

/**
 * Undo affordance under a row. Only person edits are revertible in v1:
 * a delete already has its Trash link, and relation/life-event diffs
 * store names where the write path needs ids.
 *
 * The check runs client-side purely to decide what to draw — the route
 * re-derives the same set from the log row before it writes anything.
 */
function RowActions({
  row,
  treeId,
  canWrite,
}: {
  row: ChangeRow;
  treeId: string;
  canWrite: boolean;
}) {
  if (!canWrite) return null;
  if (row.entity_type !== "person" || row.action !== "update") return null;
  if (row.is_sensitive || !row.person_id) return null;

  const fields = revertibleKeys(row.changes);
  if (fields.length === 0) return null;

  // notes/avatar_path are logged as "changed", never with their old
  // value, so a revert can't restore them — say so before the click
  // rather than leaving the reader to notice afterwards.
  //
  // Keyed on the marker itself, not on "some field was dropped": other
  // things get dropped too (an unmapped column, a clipped value), and
  // blaming those on notes and photos would be a plain untruth.
  const partial = Object.values(row.changes ?? {}).some(
    (entry) => (entry as { changed?: boolean } | null)?.changed === true,
  );

  return <RevertButton treeId={treeId} changeId={row.id} partial={partial} />;
}

/**
 * "Alleen {person}" / "Alleen {actor}" — a quiet way to narrow the feed
 * from a row that caught the reader's eye, without a permalink (which
 * the load-more architecture deliberately has no URL scheme for). Each
 * link is a clean-slate navigation to that one filter, matching the
 * PersonDrawer's existing "view history" link rather than trying to
 * combine with whatever else is currently active.
 */
function QuickFilters({
  row,
  treeId,
  personId,
  activeActor,
}: {
  row: ChangeRow;
  treeId: string;
  personId: string | null;
  activeActor: string | null;
}) {
  const t = useT();
  const showPerson = Boolean(row.person_id && row.person_id !== personId);
  const showActor = Boolean(row.actor_id && row.actor_id !== activeActor);
  if (!showPerson && !showActor) return null;

  return (
    <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5">
      {showPerson ? (
        <Link
          href={`/t/${treeId}/changes?person=${row.person_id}`}
          className="text-[11px] text-neutral-400 underline underline-offset-2 hover:text-neutral-700"
        >
          {t("changesOnlyPerson", { name: row.person_name || t("unnamed") })}
        </Link>
      ) : null}
      {showActor ? (
        <Link
          href={`/t/${treeId}/changes?actor=${row.actor_id}`}
          className="text-[11px] text-neutral-400 underline underline-offset-2 hover:text-neutral-700"
        >
          {t("changesOnlyActor", { name: actorName(row, t) })}
        </Link>
      ) : null}
    </div>
  );
}

// ─── Actor avatar ─────────────────────────────────────────────────────

// Fixed palette rather than a random hue: two members' initials should
// never come out the same colour by luck, and the same person keeps the
// same colour across sessions and devices. All -700, because white text
// on the -600 shades of amber, emerald, teal and sky lands between 3.2:1
// and 4.1:1 — under the 4.5:1 AA floor for text this size.
const AVATAR_COLORS = [
  "bg-rose-700",
  "bg-amber-700",
  "bg-emerald-700",
  "bg-sky-700",
  "bg-violet-700",
  "bg-teal-700",
];

function ActorAvatar({ row }: { row: ChangeRow }) {
  const t = useT();
  const name = actorName(row, t);
  const initial = (name.trim()[0] ?? "?").toUpperCase();
  const color = row.actor_id
    ? AVATAR_COLORS[hashToIndex(row.actor_id, AVATAR_COLORS.length)]
    : "bg-neutral-500";
  // Decoration only — the sentence beside it already says "added" or
  // "removed" in words, so the dot is a glance-level reinforcement, not
  // a second source of truth a screen reader needs to announce.
  const actionDot =
    row.action === "insert"
      ? "bg-emerald-500"
      : row.action === "delete"
        ? "bg-red-500"
        : null;

  return (
    <span
      title={name}
      // Decorative: the sentence beside it already names the actor, so
      // a screen reader reading "A" first is pure noise.
      aria-hidden
      className={`relative mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold uppercase text-white ${color}`}
    >
      {initial}
      {actionDot ? (
        <span
          className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-white ${actionDot}`}
        />
      ) : null}
    </span>
  );
}

function hashToIndex(seed: string, buckets: number): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) {
    h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return h % buckets;
}

// ─── Time ─────────────────────────────────────────────────────────────

function Timestamp({ iso }: { iso: string }) {
  // The app's language is a cookie, not the browser's — a Dutch UI on
  // an English-locale machine must still say "2 uur geleden".
  const { locale } = useLocale();
  const date = new Date(iso);
  return (
    <time
      dateTime={iso}
      title={date.toLocaleString(locale)}
      className="shrink-0 text-xs text-neutral-500"
      // Relative wording is computed against "now", and the absolute
      // title against the local timezone — both differ between the
      // server render and the browser by design.
      suppressHydrationWarning
    >
      {relativeTime(date, locale)}
    </time>
  );
}
