// Turning a week of change_log rows into something worth opening.
//
// Pure on purpose: no Supabase, no fetch, no React. The cron route does
// the querying and the sending; everything about what the mail SAYS is
// decided here, where it can be tested without a database or an inbox.
//
// The editorial rule: a digest is not a feed. Someone who reads it over
// coffee should learn what happened, not scroll a log. So the counts go
// first, the most interesting handful of changes follow, and the rest is
// a number with a link behind it.

import { readableDiff } from "@/lib/changes/field-labels";
import { changeSentence } from "@/lib/changes/sentence";
import type { ChangeRow } from "@/lib/changes/types";
import { translate, type Locale, type TranslationFn } from "@/lib/i18n/translations";

/** How many changes are quoted in full before the "and N more" line. */
const MAX_LINES = 8;
/** Diff lines per quoted change. Two is enough to see what moved. */
const MAX_DETAILS = 2;
const MAX_ACTORS = 3;

export interface DigestLine {
  sentence: string;
  details: string[];
}

export interface DigestContent {
  subject: string;
  preheader: string;
  headline: string;
  intro: string;
  countsLine: string;
  actorsLine: string | null;
  lines: DigestLine[];
  moreLine: string | null;
  cta: string;
  unsubscribeLabel: string;
  footer: string;
  /** Total rows in the window — the caller skips empty weeks on this. */
  total: number;
}

function boundT(locale: Locale): TranslationFn {
  return (key, vars) => translate(locale, key, vars);
}

/**
 * Which changes earn a line of their own.
 *
 * Deletions first, because they are the only edit that removes something
 * a reader might have wanted; then imports, which are whole-tree events;
 * then relations, where "made Anna a parent of Jan" is structural news
 * rather than a spelling fix. Ordinary field edits fill whatever space
 * is left, newest first.
 */
function priority(row: ChangeRow): number {
  if (row.action === "delete") return 0;
  if (row.action === "import") return 1;
  if (row.entity_type === "relation") return 2;
  if (row.action === "insert") return 3;
  return 4;
}

function detailLines(row: ChangeRow, t: TranslationFn): string[] {
  // The whole point of is_sensitive is that the value never leaves the
  // database. Say that a medical record changed and stop there.
  if (row.is_sensitive) return [t("changesMedicalRedacted")];

  if (row.entity_type === "tree" && row.action === "import") {
    const c = row.changes as { persons?: number; relations?: number } | null;
    if (!c) return [];
    return [
      t("changesImportSummary", {
        persons: c.persons ?? 0,
        relations: c.relations ?? 0,
      }),
    ];
  }

  return readableDiff(row.changes, t, row.entity_type)
    .slice(0, MAX_DETAILS)
    .map((d) => {
      if (d.markerOnly) return `${d.label}: ${t("changesNotesEdited")}`;
      // On a creation every field reads "— → value"; the sentence above
      // already said it was created, so only the value is news.
      if (row.action === "insert") return `${d.label}: ${d.to}`;
      // readableDiff has already collapsed both absent sides to an
      // em-dash, so "— → Jantje" and "Jantje → —" read symmetrically.
      return `${d.label}: ${d.from} → ${d.to}`;
    });
}

/** The three busiest people this week, by the name they edited under. */
function topActors(rows: ChangeRow[], t: TranslationFn): string[] {
  const counts = new Map<string, { name: string; n: number }>();
  for (const row of rows) {
    // actor_id is the identity; actor_name is a per-row snapshot, so a
    // member who renamed themselves mid-week would otherwise appear
    // twice. Rows with neither collapse into one "former member" entry.
    const key = row.actor_id ?? `name:${row.actor_name ?? ""}`;
    const name =
      row.actor_name ??
      (row.actor_id ? t("changesSomeone") : t("changesFormerMember"));
    const seen = counts.get(key);
    if (seen) seen.n += 1;
    else counts.set(key, { name, n: 1 });
  }
  return [...counts.values()]
    .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name))
    .slice(0, MAX_ACTORS)
    .map((a) => a.name);
}

/**
 * Everything the email template needs, already in the reader's language.
 *
 * `rows` must be one tree's window, in any order — the ordering that
 * matters (most interesting first) is applied here, not by the query.
 */
export function buildDigest(
  rows: ChangeRow[],
  locale: Locale,
  treeName: string
): DigestContent {
  const t = boundT(locale);

  const added = rows.filter(
    (r) => r.action === "insert" || r.action === "import"
  ).length;
  const edited = rows.filter((r) => r.action === "update").length;
  const removed = rows.filter((r) => r.action === "delete").length;

  const ranked = [...rows].sort(
    (a, b) =>
      priority(a) - priority(b) || b.created_at.localeCompare(a.created_at)
  );
  const chosen = ranked.slice(0, MAX_LINES);
  const remaining = rows.length - chosen.length;
  const actors = topActors(rows, t);

  return {
    subject:
      rows.length === 1
        ? t("digestSubjectSingle", { tree: treeName })
        : t("digestSubject", { tree: treeName, count: rows.length }),
    preheader: t("digestCounts", { added, edited, removed }),
    headline: t("digestHeadline", { tree: treeName }),
    intro: t("digestIntro"),
    countsLine: t("digestCounts", { added, edited, removed }),
    actorsLine:
      actors.length > 0
        ? t("digestActors", { names: actors.join(", ") })
        : null,
    lines: chosen.map((row) => ({
      sentence: changeSentence(row, t),
      details: detailLines(row, t),
    })),
    moreLine:
      remaining > 0
        ? remaining === 1
          ? t("digestMoreSingle")
          : t("digestMore", { count: remaining })
        : null,
    cta: t("digestCta"),
    unsubscribeLabel: t("digestUnsubscribe"),
    footer: t("digestFooter", { tree: treeName }),
    total: rows.length,
  };
}
