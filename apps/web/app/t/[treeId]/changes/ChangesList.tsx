"use client";

import { Fragment, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import { useLocale, useT } from "@/lib/i18n/context";
import {
  eventKindLabel,
  readableDiff,
  relationKindLabel,
  EMPTY_VALUE,
} from "@/lib/changes/field-labels";

/** One row of list_tree_changes (migration 0047). */
export interface ChangeRow {
  id: string;
  actor_id: string | null;
  actor_name: string | null;
  is_self: boolean;
  entity_type:
    | "person"
    | "relation"
    | "life_event"
    | "medical_condition"
    | "medical_document"
    | "photo"
    | "tree";
  entity_id: string | null;
  person_id: string | null;
  person_name: string | null;
  related_person_id: string | null;
  related_person_name: string | null;
  entity_label: string | null;
  action: "insert" | "update" | "delete" | "import";
  changes: Record<string, { o?: unknown; n?: unknown; changed?: boolean }> | null;
  is_sensitive: boolean;
  created_at: string;
}

export function ChangesList({
  treeId,
  rows,
  personId,
  isFirstPage,
}: {
  treeId: string;
  rows: ChangeRow[];
  /** Set when the feed is filtered to one person's history. */
  personId: string | null;
  isFirstPage: boolean;
}) {
  const t = useT();
  const { locale } = useLocale();
  const local = useLocalTime();

  if (rows.length === 0) {
    // Landing on an empty page via "Older changes" is not the same as
    // an empty history — it means the previous page ended exactly on
    // the page boundary, and the reader needs a way back.
    return (
      <div className="rounded-md border border-neutral-200 bg-white p-6 text-sm text-neutral-600">
        {!isFirstPage ? (
          <>
            {t("changesNoOlder")}{" "}
            <Link
              href={feedHref(treeId, personId)}
              className="underline underline-offset-2 hover:text-neutral-900"
            >
              {t("changesBackToLatest")}
            </Link>
          </>
        ) : personId ? (
          t("changesEmptyPerson")
        ) : (
          t("changesEmpty")
        )}
      </div>
    );
  }

  const groups = groupByDay(rows, local);

  return (
    <div className="space-y-6">
      {groups.map((group) => (
        <section key={group.key} aria-labelledby={`day-${group.key}`}>
          <h3
            id={`day-${group.key}`}
            className="sticky top-0 z-10 -mx-6 mb-2 bg-neutral-50 px-6 py-2 text-xs font-medium uppercase tracking-wide text-neutral-500"
            // "Today" / "Yesterday" are relative to the clock, so the
            // server's wording can differ from the browser's around
            // midnight. The grouping itself matches on both passes.
            suppressHydrationWarning
          >
            {dayHeading(group.key, local, locale, t)}
          </h3>

          <ul className="overflow-hidden rounded-md border border-neutral-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
            {group.rows.map((row) => (
              <li
                key={row.id}
                className="flex gap-3 border-b border-neutral-100 px-4 py-3 last:border-b-0"
              >
                <ActorAvatar row={row} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <p className="min-w-0 break-words text-sm text-neutral-800">
                      <Sentence row={row} treeId={treeId} />
                    </p>
                    <Timestamp iso={row.created_at} />
                  </div>
                  <Details row={row} treeId={treeId} />
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function feedHref(treeId: string, personId: string | null): string {
  return personId
    ? `/t/${treeId}/changes?person=${personId}`
    : `/t/${treeId}/changes`;
}

const neverChanges = () => () => {};

/**
 * False while rendering on the server and through hydration, true once
 * the browser has taken over. Everything that depends on the reader's
 * clock or timezone — day grouping, "2 hours ago" — waits for this, so
 * both passes agree and the relative times are computed against the
 * browser's now rather than whenever the server rendered the page.
 *
 * useSyncExternalStore rather than a useState/useEffect flag: it's the
 * one hook that takes a separate server snapshot, so React flips the
 * value as part of hydration instead of scheduling a second render.
 */
function useLocalTime(): boolean {
  return useSyncExternalStore(
    neverChanges,
    () => true,
    () => false
  );
}

// ─── Sentence ─────────────────────────────────────────────────────────

function Sentence({ row, treeId }: { row: ChangeRow; treeId: string }) {
  const t = useT();

  const actor = (
    <span className="font-medium text-neutral-900">{actorName(row, t)}</span>
  );

  const person = <PersonRef row={row} treeId={treeId} which="person" />;
  const related = <PersonRef row={row} treeId={treeId} which="related" />;
  // Kept capitalised: it lands inside parentheses ("a life event
  // (Baptism)"), which sidesteps the article problem entirely — "a
  // alias event" and "a event event" were both reachable before.
  const label =
    row.entity_type === "life_event" ? eventKindLabel(row.entity_label, t) : "";

  const template = sentenceTemplate(row, t);
  return <>{fill(template, { actor, person, related, label })}</>;
}

function sentenceTemplate(row: ChangeRow, t: ReturnType<typeof useT>): string {
  const { entity_type: type, action } = row;

  if (type === "medical_condition") {
    if (action === "insert") return t("changesMedicalAdded");
    if (action === "delete") return t("changesMedicalRemoved");
    return t("changesMedicalUpdated");
  }
  // Only owners and admins ever receive these rows — list_tree_changes
  // (0049) drops them for everyone else, because "added a document to
  // Anna" is itself the medical fact. The sentence therefore never names
  // the file, only that something was attached.
  if (type === "medical_document") {
    if (action === "insert") return t("changesMedDocAdded");
    if (action === "delete") return t("changesMedDocRemoved");
    return t("changesMedDocUpdated");
  }
  if (type === "tree") return t("changesImported");

  if (type === "person") {
    if (action === "insert") return t("changesPersonInsert");
    if (action === "delete") return t("changesPersonDelete");
    return t("changesPersonUpdate");
  }
  if (type === "relation") {
    // person1 is the CHILD on a parent_child edge (0001_init.sql), so
    // the generic "linked {person} and {related}" states the
    // relationship backwards. Say who became whose parent instead.
    if (row.entity_label === "parent_child") {
      if (action === "insert") return t("changesParentInsert");
      if (action === "delete") return t("changesParentDelete");
      return t("changesParentUpdate");
    }
    if (action === "insert") return t("changesRelationInsert");
    if (action === "delete") return t("changesRelationDelete");
    return t("changesRelationUpdate");
  }
  if (type === "life_event") {
    // "other" has no useful label of its own — "a life event (Event)"
    // reads like a bug. Drop the parenthetical for it.
    const vague = !row.entity_label || row.entity_label === "other";
    if (action === "insert") {
      return vague ? t("changesEventInsertPlain") : t("changesEventInsert");
    }
    if (action === "delete") {
      return vague ? t("changesEventDeletePlain") : t("changesEventDelete");
    }
    return vague ? t("changesEventUpdatePlain") : t("changesEventUpdate");
  }
  if (type === "photo") {
    if (action === "insert") return t("changesPhotoInsert");
    if (action === "delete") return t("changesPhotoDelete");
    return t("changesPhotoUpdate");
  }
  return t("changesGeneric");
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

function actorName(row: ChangeRow, t: ReturnType<typeof useT>): string {
  if (row.is_self) return t("changesYou");
  if (row.actor_name) return row.actor_name;
  // actor_id survives the account; it's only nulled when the auth user
  // is deleted outright.
  return row.actor_id ? t("changesSomeone") : t("changesFormerMember");
}

function PersonRef({
  row,
  treeId,
  which,
}: {
  row: ChangeRow;
  treeId: string;
  which: "person" | "related";
}) {
  const t = useT();
  const id = which === "person" ? row.person_id : row.related_person_id;
  const name = which === "person" ? row.person_name : row.related_person_name;
  const text = name || t("unnamed");

  // A person the log says was just deleted has no page to link to.
  const deleted =
    which === "person" && row.entity_type === "person" && row.action === "delete";

  if (!id || deleted) {
    return <span className="font-medium text-neutral-900">{text}</span>;
  }
  return (
    <Link
      href={`/t/${treeId}/tree-v6/${id}`}
      className="font-medium text-neutral-900 underline decoration-neutral-300 underline-offset-2 hover:decoration-neutral-800"
    >
      {text}
    </Link>
  );
}

// ─── Detail block under the sentence ──────────────────────────────────

function Details({ row, treeId }: { row: ChangeRow; treeId: string }) {
  const t = useT();

  if (row.is_sensitive) {
    return (
      <p className="mt-1 text-xs italic text-neutral-500">
        {t("changesMedicalRedacted")}
      </p>
    );
  }

  if (row.entity_type === "person" && row.action === "delete") {
    return (
      <Link
        href={`/t/${treeId}/trash`}
        className="mt-1 inline-block text-xs text-neutral-500 underline underline-offset-2 hover:text-neutral-800"
      >
        {t("changesDeletedRestoreHint")}{" "}
        <span aria-hidden>→</span>
      </Link>
    );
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

  const kindChip =
    row.entity_type === "relation" ? relationKindLabel(row.entity_label, t) : null;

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
        <span key={d.field} className="min-w-0 break-words text-xs text-neutral-600">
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

  return (
    <span
      title={name}
      // Decorative: the sentence beside it already names the actor, so
      // a screen reader reading "A" first is pure noise.
      aria-hidden
      className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold uppercase text-white ${color}`}
    >
      {initial}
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

function relativeTime(date: Date, locale: string): string {
  const mins = Math.round((Date.now() - date.getTime()) / 60000);
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });

  if (Math.abs(mins) < 60) return rtf.format(-mins, "minute");
  const hours = Math.round(mins / 60);
  if (Math.abs(hours) < 24) return rtf.format(-hours, "hour");
  const days = Math.round(hours / 24);
  if (Math.abs(days) < 30) return rtf.format(-days, "day");
  return date.toLocaleDateString(locale);
}

// ─── Day grouping ─────────────────────────────────────────────────────

interface DayGroup {
  key: string;
  rows: ChangeRow[];
}

/**
 * Days are the reader's days, not UTC's. Amsterdam runs an hour or two
 * ahead, so anything edited before 02:00 local falls on the previous UTC
 * date — grouping on the raw timestamp prefix would file a 01:30 edit
 * under "Yesterday" while the row right below it says "9 hours ago".
 *
 * Local time isn't available during SSR, hence the `local` flag: the
 * server pass and the first client pass both group by the UTC slice and
 * therefore hydrate identically, and the effect below re-groups once the
 * browser's timezone is known.
 */
function groupByDay(rows: ChangeRow[], local: boolean): DayGroup[] {
  const groups: DayGroup[] = [];
  for (const row of rows) {
    const key = local ? localDayKey(row.created_at) : row.created_at.slice(0, 10);
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.rows.push(row);
    else groups.push({ key, rows: [row] });
  }
  return groups;
}

function localDayKey(iso: string): string {
  const d = new Date(iso);
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${month}-${day}`;
}

function dayHeading(
  key: string,
  local: boolean,
  locale: string,
  t: ReturnType<typeof useT>
): string {
  const now = new Date();
  const today = local ? localDayKey(now.toISOString()) : now.toISOString().slice(0, 10);
  const yesterdayDate = new Date(Date.now() - 86_400_000);
  const yesterday = local
    ? localDayKey(yesterdayDate.toISOString())
    : yesterdayDate.toISOString().slice(0, 10);
  if (key === today) return t("changesToday");
  if (key === yesterday) return t("changesYesterday");

  // Midday UTC keeps the formatted date on the intended day regardless
  // of which side of UTC the reader sits on.
  return new Date(`${key}T12:00:00Z`).toLocaleDateString(locale, {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}
