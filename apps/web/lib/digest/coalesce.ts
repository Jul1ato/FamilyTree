// What actually happened this week, as opposed to what was logged.
//
// change_log is an append-only record of every write, which is exactly
// what the history feed needs and exactly what a digest must not repeat.
// A person added and then deleted again produces two rows; re-parenting
// somebody produces a delete and an insert per edge; fixing a typo three
// times produces three rows. Mailing that one-row-per-line reads as
// noise — "A member deleted Romeijn Jack van Beek" twice, "made Meike a
// parent of Romeijn Jack van Beek" three times — and worse, it inflates
// the counts at the top so the family is told nine people were added
// when one was.
//
// So the mail is built from what the week NETTED to. Two passes:
//
//   1. Per entity — every row about the same person/relation/event is
//      folded into one outcome: added, edited, removed, or churn (it
//      appeared and was gone again before anyone read this).
//   2. Per sentence — outcomes that would render as the same line for
//      the same actor (three separate parent edges, same two people)
//      become one line carrying how many it stands for.
//
// Nothing here touches the database, and nothing is discarded from it:
// this is a render-time reading of rows that stay exactly as written.
// The full history is one click away in the email, and that link is the
// promise this file is allowed to lean on.

import type { ChangeRow } from "@/lib/changes/types";

/**
 * What a week did to one entity.
 *
 * "churn" is the one that isn't in change_log's vocabulary: the entity
 * was created and removed again inside the same window, so the tree
 * looks today exactly as it did before — news of a sort, but not an
 * addition and not a removal.
 */
export type NetAction = "added" | "edited" | "removed" | "churn";

export interface CoalescedGroup {
  /**
   * A synthetic row that reads correctly through `changeSentence` and
   * `readableDiff` — same shape as a real one, so nothing downstream
   * has to know this file exists.
   *
   * Its provenance is deliberately mixed: the actor and the action come
   * from the row that DEFINED the outcome (whoever did the insert, for
   * an addition), while the names and the timestamp come from the most
   * recent row, so a person renamed after being added still reads under
   * the name the tree has now. Attributing "added Jan" to whoever
   * happened to edit him last would be a small lie in someone's inbox.
   */
  representative: ChangeRow;
  net: NetAction;
  /** How many distinct entities this single line stands for. */
  occurrences: number;
}

export interface CoalescedWeek {
  groups: CoalescedGroup[];
  /**
   * Distinct entities per outcome — the honest numbers. Churn is in
   * none of them on purpose: nothing was added if it is gone again.
   */
  counts: { added: number; edited: number; removed: number };
  /** Entities that came and went inside the window. */
  churned: number;
  /** change_log rows behind all of the above. */
  rawTotal: number;
}

/** The `{o,n}` / `{changed:true}` diff shape, narrowed from unknown. */
interface DiffEntry {
  o?: unknown;
  n?: unknown;
  changed?: boolean;
}

function byTime(a: ChangeRow, b: ChangeRow): number {
  return a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id);
}

function asDiffEntry(raw: unknown): DiffEntry | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const entry = raw as DiffEntry;
  // Notes are recorded as "something changed" and never as a value, so
  // there is no before/after to fold — the marker is the whole entry.
  if (entry.changed === true) return { changed: true };
  if ("o" in entry || "n" in entry) return entry;
  return null;
}

/** Absent, null and "" all mean "nothing there" when comparing sides. */
function sameValue(a: unknown, b: unknown): boolean {
  const norm = (v: unknown) => (v === null || v === undefined ? "" : v);
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
}

export interface MergedDiff {
  changes: Record<string, unknown> | null;
  /**
   * There WAS something to merge and it all cancelled out — as opposed
   * to there having been no diff to read in the first place, which is
   * what a redacted row or a row written without one looks like. Only
   * the first of those is grounds for dropping a change from the mail;
   * the second is simply a change we can't quote.
   */
  reverted: boolean;
}

/**
 * Every diff in the group as one diff: earliest "before", latest
 * "after", and fields that ended up where they started dropped
 * entirely. Somebody who fixed a typo and then fixed it back did not
 * change anything, and the digest should not claim they did.
 */
/**
 * Exported for `lib/changes/bursts.ts`, which needs the same
 * earliest-before/latest-after folding for a burst's collapsed diff
 * chips — no behavior change to the digest that owns this function.
 */
export function mergeDiffs(ordered: ChangeRow[]): MergedDiff {
  const merged = new Map<string, DiffEntry>();

  for (const row of ordered) {
    const changes = row.changes;
    if (!changes || typeof changes !== "object" || Array.isArray(changes)) {
      continue;
    }
    for (const [field, raw] of Object.entries(changes)) {
      const entry = asDiffEntry(raw);
      if (!entry) continue;
      const seen = merged.get(field);
      if (!seen) {
        merged.set(field, { ...entry });
        continue;
      }
      if (seen.changed === true || entry.changed === true) {
        // A marker-only field can't be merged into a before/after pair;
        // once one edit was unquotable the whole field is.
        merged.set(field, { changed: true });
        continue;
      }
      // Later row wins the "after"; the first row keeps the "before" —
      // including the case where the first row HAD no before, which is
      // what an insert's `{n: value}` means and must stay meaning.
      const next: DiffEntry = {};
      if ("o" in seen) next.o = seen.o;
      if ("n" in entry) next.n = entry.n;
      else if ("n" in seen) next.n = seen.n;
      merged.set(field, next);
    }
  }

  const out: Record<string, unknown> = {};
  for (const [field, entry] of merged) {
    if (entry.changed === true) {
      out[field] = { changed: true };
      continue;
    }
    if (sameValue(entry.o, entry.n)) continue;
    out[field] = entry;
  }
  const empty = Object.keys(out).length === 0;
  return { changes: empty ? null : out, reverted: empty && merged.size > 0 };
}

function makeRepresentative(
  definer: ChangeRow,
  ordered: ChangeRow[],
  action: ChangeRow["action"],
  changes: Record<string, unknown> | null,
  sensitive: boolean
): ChangeRow {
  const last = ordered[ordered.length - 1];
  return {
    ...definer,
    person_name: last.person_name ?? definer.person_name,
    related_person_name: last.related_person_name ?? definer.related_person_name,
    entity_label: definer.entity_label ?? last.entity_label,
    action,
    // One sensitive row in the group makes the whole group sensitive,
    // and a sensitive group carries no diff at all. The value never
    // leaves the database; this is the second lock on that, after the
    // RPC's own redaction.
    changes: sensitive ? null : changes,
    is_sensitive: sensitive,
    // Ranked on when the entity was last touched, not on when it first
    // appeared — a person added on Monday and finished on Friday is
    // Friday's news.
    created_at: last.created_at,
  };
}

/** One entity's week, netted. @returns null when it amounts to nothing. */
function netEntity(bucket: ChangeRow[]): CoalescedGroup | null {
  const ordered = [...bucket].sort(byTime);
  const last = ordered[ordered.length - 1];
  const sensitive = ordered.some((r) => r.is_sensitive);

  // An import is a whole-tree event written by the importer rather than
  // by the 0047 trigger, and its `changes` is a summary
  // ({persons, relations}) rather than a diff. It passes through
  // untouched — there is nothing to net it against.
  const imported = [...ordered].reverse().find((r) => r.action === "import");
  if (imported) {
    return { representative: { ...imported }, net: "added", occurrences: 1 };
  }

  // A record_hint row's `changes` is a decision snapshot
  // ({decision, eventtype, eventplace, ...}), not a before/after diff —
  // mergeDiffs below is built for {o,n} pairs and would silently discard
  // every flat field in it, which would make sentenceTemplate fall back
  // to "made a change" in the mail. Only 'accepted' rows ever reach this
  // function (coalesceChanges filters dismissed/restored out before
  // grouping), so passing the latest one through untouched — the same
  // move the 'imported' branch above makes — is enough.
  if (last.entity_type === "record_hint") {
    return { representative: { ...last }, net: "edited", occurrences: 1 };
  }

  const inserted = ordered.find((r) => r.action === "insert");
  const removed = last.action === "delete";

  if (inserted && removed) {
    return {
      representative: makeRepresentative(last, ordered, "delete", null, sensitive),
      net: "churn",
      occurrences: 1,
    };
  }
  if (inserted) {
    return {
      representative: makeRepresentative(
        inserted,
        ordered,
        "insert",
        mergeDiffs(ordered).changes,
        sensitive
      ),
      net: "added",
      occurrences: 1,
    };
  }
  if (removed) {
    // The 0047 trigger nulls `changes` on delete, and edits made before
    // a deletion are not worth quoting either — the thing is gone.
    return {
      representative: makeRepresentative(last, ordered, "delete", null, sensitive),
      net: "removed",
      occurrences: 1,
    };
  }

  const merged = mergeDiffs(ordered);
  // Edited and put back. Not a line, and not a number either. A row we
  // simply couldn't read a diff from still counts — silence about what
  // moved is not the same as nothing having moved.
  if (merged.reverted && !sensitive) return null;
  return {
    representative: makeRepresentative(
      last,
      ordered,
      "update",
      merged.changes,
      sensitive
    ),
    net: "edited",
    occurrences: 1,
  };
}

/**
 * The week as a reader would describe it.
 *
 * `rows` is one tree's window in any order and is never mutated — the
 * caller's array is also the one the actor tally is counted over.
 */
export function coalesceChanges(rows: ChangeRow[]): CoalescedWeek {
  // A dismissed (or restored-then-still-pending) Vondsten find is not
  // family news the way an accepted one is — it's a reviewer saying "not
  // this one", which nobody's inbox needs to hear about. Filtered here,
  // ahead of the entity grouping below, rather than given its own
  // NetAction: an accepted find nets like any other update from this
  // point on, which is exactly what it is.
  const relevant = rows.filter(
    (r) =>
      r.entity_type !== "record_hint" ||
      (r.changes as { decision?: string } | null)?.decision === "accepted"
  );

  // Pass 1 — everything about one entity, together. Rows with no
  // entity_id (imports, and anything else written without one) key on
  // their own id, which makes each its own group: passing through is
  // the safe reading when there is nothing to group by.
  const byEntity = new Map<string, ChangeRow[]>();
  for (const row of relevant) {
    const key = `${row.entity_type}:${row.entity_id ?? `row:${row.id}`}`;
    const bucket = byEntity.get(key);
    if (bucket) bucket.push(row);
    else byEntity.set(key, [row]);
  }

  const netted: CoalescedGroup[] = [];
  for (const bucket of byEntity.values()) {
    const group = netEntity(bucket);
    if (group) netted.push(group);
  }

  // An edge to somebody who is no longer there went with them.
  //
  // Deleting a person cascades to their relations, life events and
  // photos in the database, but the 0047 trigger does not log the
  // cascade — the relations' insert rows are left behind with no
  // matching delete. Read literally, a week in which a person was
  // added, linked to both parents and deleted again reports six new
  // links to somebody who isn't in the tree. The person's own outcome
  // is the whole story; everything hanging off them goes with them.
  const gone = new Set<string>();
  for (const group of netted) {
    const r = group.representative;
    if (r.entity_type !== "person") continue;
    if (group.net !== "churn" && group.net !== "removed") continue;
    const id = r.person_id ?? r.entity_id;
    if (id) gone.add(id);
  }
  const surviving =
    gone.size === 0
      ? netted
      : netted.filter((group) => {
          const r = group.representative;
          if (r.entity_type === "person") return true;
          if (r.person_id && gone.has(r.person_id)) return false;
          if (r.related_person_id && gone.has(r.related_person_id)) return false;
          return true;
        });

  // Pass 2 — outcomes that would render as the same sentence become one
  // line with a count. Keyed on the sentence's own ingredients plus the
  // actor: three parent edges between the same two people read
  // identically and are one piece of news, but the same sentence from
  // two different members is two, and merging them would put words in
  // somebody's mouth.
  const displayed = new Map<string, CoalescedGroup>();
  for (const group of surviving) {
    const r = group.representative;
    const key = [
      group.net,
      r.entity_type,
      r.entity_label ?? "",
      r.person_id ?? r.person_name ?? "",
      r.related_person_id ?? r.related_person_name ?? "",
      r.actor_id ?? r.actor_name ?? "",
    ].join("|");
    const seen = displayed.get(key);
    if (!seen) {
      displayed.set(key, group);
      continue;
    }
    seen.occurrences += group.occurrences;
    if (group.representative.created_at > seen.representative.created_at) {
      seen.representative = group.representative;
    }
  }

  const groups = [...displayed.values()];
  const counts = { added: 0, edited: 0, removed: 0 };
  let churned = 0;
  for (const group of groups) {
    if (group.net === "added") counts.added += group.occurrences;
    else if (group.net === "edited") counts.edited += group.occurrences;
    else if (group.net === "removed") counts.removed += group.occurrences;
    else churned += group.occurrences;
  }

  return { groups, counts, churned, rawTotal: rows.length };
}
