// Time helpers shared by every client component that renders a
// change_log timestamp — the feed's day headings, the header stats
// strip, and (once bursts exist) the collapsed-row timestamp too.
//
// Extracted out of ChangesList.tsx rather than duplicated: relative time
// and day-boundary math both depend on the reader's clock and timezone,
// which are unknowable during SSR, and the hydration trick that makes
// that safe (`useLocalTime`) is exactly the kind of thing that must stay
// written once.

import { useSyncExternalStore } from "react";
import type { TranslationFn } from "@/lib/i18n/translations";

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
export function useLocalTime(): boolean {
  return useSyncExternalStore(
    neverChanges,
    () => true,
    () => false
  );
}

export function relativeTime(date: Date, locale: string): string {
  const mins = Math.round((Date.now() - date.getTime()) / 60000);
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });

  if (Math.abs(mins) < 60) return rtf.format(-mins, "minute");
  const hours = Math.round(mins / 60);
  if (Math.abs(hours) < 24) return rtf.format(-hours, "hour");
  const days = Math.round(hours / 24);
  if (Math.abs(days) < 30) return rtf.format(-days, "day");
  return date.toLocaleDateString(locale);
}

export function localDayKey(iso: string): string {
  const d = new Date(iso);
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${month}-${day}`;
}

export interface DayGroup<T> {
  key: string;
  rows: T[];
}

/**
 * Days are the reader's days, not UTC's. Amsterdam runs an hour or two
 * ahead, so anything edited before 02:00 local falls on the previous UTC
 * date — grouping on the raw timestamp prefix would file a 01:30 edit
 * under "Yesterday" while the row right below it says "9 hours ago".
 *
 * `local` is `false` during SSR and the first client pass (both group by
 * the UTC slice and therefore hydrate identically); `useLocalTime()`
 * flips it once the browser's timezone is known.
 *
 * Generic over the item, with the timestamp read via `getIso`, so the
 * same function groups plain rows and burst-collapsed items — a burst's
 * representative day is its leader's, not some average of the run.
 */
export function groupByDay<T>(
  items: readonly T[],
  getIso: (item: T) => string,
  local: boolean
): DayGroup<T>[] {
  const groups: DayGroup<T>[] = [];
  for (const item of items) {
    const iso = getIso(item);
    const key = local ? localDayKey(iso) : iso.slice(0, 10);
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.rows.push(item);
    else groups.push({ key, rows: [item] });
  }
  return groups;
}

export function dayHeading(
  key: string,
  local: boolean,
  locale: string,
  t: TranslationFn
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
