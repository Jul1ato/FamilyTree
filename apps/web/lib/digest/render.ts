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
//
// Which is why nothing below works on raw rows. coalesce.ts folds the
// log into what the week NETTED to first — a person added and deleted
// again is not two lines and not two numbers — and this file renders
// those outcomes. The counts at the top are entities, not writes, and
// they are the thing a reader trusts without checking.

import { EMPTY_VALUE, readableDiff } from "@/lib/changes/field-labels";
import { changeSentence } from "@/lib/changes/sentence";
import type { ChangeRow } from "@/lib/changes/types";
import { translate, type Locale, type TranslationFn } from "@/lib/i18n/translations";
import { coalesceChanges, type CoalescedGroup } from "./coalesce";

/** How many changes are quoted in full before the "and N more" line. */
const MAX_LINES = 8;
/** Diff lines per quoted change. Two is enough to see what moved. */
const MAX_DETAILS = 2;
const MAX_ACTORS = 3;

export interface DigestLine {
  sentence: string;
  details: string[];
}

/** The AI summary block, or null when there isn't one. */
export interface DigestAi {
  paragraphs: string[];
  label: string;
  disclaimer: string;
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
  /**
   * Vondsten's nightly scan, folded into the same mail rather than a
   * separate one — a line, not a section, and never what decides whether
   * this digest sends at all (see buildDigestOptions.hintsCount's own
   * comment). Null when nothing was found in the window.
   */
  hintsLine: string | null;
  hintsCta: string | null;
  unsubscribeLabel: string;
  footer: string;
  /**
   * A few sentences at the top, written by a model from these same
   * changes. Null whenever the model wasn't reachable, declined, or was
   * never asked — the rest of the email is unaffected, which is the
   * whole point of it being optional here rather than a precondition.
   */
  ai: DigestAi | null;
  /** Net changes in the window — the caller skips empty weeks on this. */
  total: number;
}

export interface BuildDigestOptions {
  /**
   * actor_id → a name, for rows whose `actor_name` snapshot is null.
   * Resolved by the caller (it needs the database); everything here
   * just substitutes it. The snapshot always wins where it exists —
   * a member reads under the name they edited as.
   */
  actorNames?: Map<string, string>;
  /** Paragraphs from the model, or null/absent to render no AI block. */
  aiSummary?: string[] | null;
  /**
   * Hints found in this same window. Deliberately NOT part of `total` and
   * never what turns an empty week into a sent one — the cron still bails
   * on `no_changes` before this function is ever called, so a week with
   * only finds and no tree changes sends nothing yet (a known v1 gap,
   * not an oversight: folding it into the send-or-not decision needs its
   * own idempotency story, since record_hints has no ledger of its own).
   */
  hintsCount?: number;
}

function boundT(locale: Locale): TranslationFn {
  return (key, vars) => translate(locale, key, vars);
}

/**
 * Which changes earn a line of their own.
 *
 * An import first, because it is a whole-tree event. Then new people —
 * the single most interesting thing that can happen to a family tree —
 * followed by the links that place them, then anything that was
 * removed. Ordinary field edits fill whatever space is left, newest
 * first, and churn brings up the rear: it is worth a quiet mention and
 * nothing more.
 *
 * (This used to lead with deletions, which is how a week of link/unlink
 * churn ended up filling all eight slots with the same two sentences.)
 */
function groupPriority(group: CoalescedGroup): number {
  const row = group.representative;
  if (row.action === "import") return 0;
  if (group.net === "added") {
    if (row.entity_type === "person") return 1;
    if (row.entity_type === "relation") return 2;
    return 4;
  }
  if (group.net === "removed") return 3;
  if (group.net === "edited") return 5;
  return 6;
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

  const person = row.person_name?.trim() ?? "";
  return readableDiff(row.changes, t, row.entity_type)
    .filter((d) => {
      if (row.action !== "insert" || d.markerOnly) return true;
      const value = d.to.trim();
      // "Anna added Romeijn Jack van Beek" followed by "Full name:
      // Romeijn Jack van Beek" and "First: Romeijn Jack" spends both
      // detail lines on what the reader has just read — and pushes the
      // birth year, which is the interesting part, off the mail.
      if (value && person && person.includes(value)) return false;
      // And a field that was created empty is not a fact about anyone.
      return value !== "" && value !== EMPTY_VALUE;
    })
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

/**
 * One name per member, for the whole email.
 *
 * actor_name is a per-row snapshot and the resolved map is a fallback
 * for the rows that have none, so the same person can arrive as
 * "Julian" on one row and as nothing at all on the next — and an email
 * that calls them "Julian" in one line and "julian" in another reads
 * like two people. The snapshot wins wherever there is one (it is the
 * name they chose), the earliest one at that, and the resolved name
 * fills the rest.
 */
export function actorLabels(
  rows: ChangeRow[],
  resolved: Map<string, string> | undefined
): Map<string, string> {
  const labels = new Map<string, string>();
  for (const row of rows) {
    if (!row.actor_id) continue;
    const snapshot = row.actor_name?.trim();
    if (snapshot && !labels.has(row.actor_id)) labels.set(row.actor_id, snapshot);
  }
  for (const [id, name] of resolved ?? []) {
    if (!labels.has(id)) labels.set(id, name);
  }
  return labels;
}

/**
 * The three busiest people this week.
 *
 * Counted over the raw rows rather than the netted groups on purpose:
 * "most active" is about who was working, and an evening spent
 * re-parenting somebody is work whether or not the tree ended up
 * different. The numbers at the top of the mail are the honest ones.
 */
function topActors(
  rows: ChangeRow[],
  t: TranslationFn,
  labels: Map<string, string>
): string[] {
  const counts = new Map<
    string,
    { name: string; n: number; unresolved: boolean }
  >();
  for (const row of rows) {
    // actor_id is the identity; actor_name is a per-row snapshot, so a
    // member who renamed themselves mid-week would otherwise appear
    // twice. Rows with neither collapse into one "former member" entry.
    const key = row.actor_id ?? `name:${row.actor_name ?? ""}`;
    const name = row.actor_id ? labels.get(row.actor_id) ?? null : null;
    const seen = counts.get(key);
    if (seen) seen.n += 1;
    else {
      counts.set(key, {
        name: name ?? (row.actor_id ? t("changesSomeone") : t("changesFormerMember")),
        n: 1,
        // An account that exists but cannot be named is "A member", and
        // "Most active: A member, julian" is the line that made this
        // email read as machine output. A name we don't have is better
        // left out than printed as a placeholder.
        unresolved: name === null && row.actor_id !== null,
      });
    }
  }
  return [...counts.values()]
    .filter((a) => !a.unresolved)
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
  treeName: string,
  opts: BuildDigestOptions = {}
): DigestContent {
  const t = boundT(locale);
  const week = coalesceChanges(rows);

  const labels = actorLabels(rows, opts.actorNames);
  const named = (row: ChangeRow): ChangeRow => {
    if (!row.actor_id) return row;
    const name = labels.get(row.actor_id);
    return name && name !== row.actor_name ? { ...row, actor_name: name } : row;
  };

  // Churn is rendered for people and dropped for everything else. "Anna
  // briefly added and removed Jan" is worth a line — somebody may have
  // meant to keep him. A relation, event or photo that came and went is
  // housekeeping, and printing it is how a digest fills up with things
  // nobody needs to know.
  const visible = week.groups.filter(
    (g) => g.net !== "churn" || g.representative.entity_type === "person"
  );

  const ranked = [...visible].sort(
    (a, b) =>
      groupPriority(a) - groupPriority(b) ||
      b.representative.created_at.localeCompare(a.representative.created_at)
  );
  const chosen = ranked.slice(0, MAX_LINES);
  const remaining = visible.length - chosen.length;
  const actors = topActors(rows, t, labels);

  const { added, edited, removed } = week.counts;
  const total = added + edited + removed;

  const lines: DigestLine[] = chosen.map((group) => {
    const row = named(group.representative);
    if (group.net === "churn") {
      return {
        sentence: t("digestChurn", { person: row.person_name || t("unnamed") }),
        details: [],
      };
    }
    const sentence = changeSentence(row, t);
    return {
      sentence:
        group.occurrences > 1
          ? `${sentence} ${t("digestRepeat", { count: group.occurrences })}`
          : sentence,
      details: detailLines(row, t),
    };
  });

  const ai: DigestAi | null =
    opts.aiSummary && opts.aiSummary.length > 0
      ? {
          paragraphs: opts.aiSummary,
          label: t("digestAiLabel"),
          disclaimer: t("digestAiDisclaimer"),
        }
      : null;

  const hintsCount = opts.hintsCount ?? 0;

  return {
    subject:
      total === 1
        ? t("digestSubjectSingle", { tree: treeName })
        : t("digestSubject", { tree: treeName, count: total }),
    // The inbox preview line. When there is a summary it has to say so
    // there too — that is the first place a reader is exposed to it,
    // before anything is opened.
    preheader: ai
      ? t("digestAiPreheader")
      : t("digestCounts", { added, edited, removed }),
    headline: t("digestHeadline", { tree: treeName }),
    intro: t("digestIntro"),
    countsLine: t("digestCounts", { added, edited, removed }),
    actorsLine:
      actors.length > 0
        ? t("digestActors", { names: actors.join(", ") })
        : null,
    lines,
    moreLine:
      remaining > 0
        ? remaining === 1
          ? t("digestMoreSingle")
          : t("digestMore", { count: remaining })
        : null,
    cta: t("digestCta"),
    hintsLine:
      hintsCount > 0
        ? hintsCount === 1
          ? t("digestHintsLineSingle")
          : t("digestHintsLine", { count: hintsCount })
        : null,
    hintsCta: hintsCount > 0 ? t("digestHintsCta") : null,
    unsubscribeLabel: t("digestUnsubscribe"),
    footer: t("digestFooter", { tree: treeName }),
    ai,
    total,
  };
}
