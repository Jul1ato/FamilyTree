// Collapsing a burst of small edits into one expandable row.
//
// Fixing three typos in a row produces three change_log rows, each a
// full row in the feed — accurate, but noisy in a way that crowds out
// the edit two minutes earlier that actually mattered. This folds a RUN
// of small, same-actor, same-person, same-kind updates into one row
// with an expander, without discarding anything: the constituent rows
// stay exactly as `list_tree_changes` returned them and render verbatim
// once expanded, each keeping its own Revert.
//
// Deliberately NOT the digest's coalesceChanges (lib/digest/coalesce.ts):
// that function nets a week down to outcomes and rewrites representative
// rows for an email that has to stay short — an insert-then-delete
// becomes "churn" and disappears. An audit feed has the opposite job: it
// must never make a row disappear, only fold its presentation. Inserts,
// deletes, imports, finds decisions and sensitive rows are never
// absorbed into a burst — each of those IS the news on its own.

import { mergeDiffs } from "@/lib/digest/coalesce";
import type { ChangeRow } from "./types";

/** Rows this close together, same actor+person+kind, read as one edit. */
const BURST_WINDOW_MS = 15 * 60 * 1000;

export interface ChangeItem {
  kind: "single";
  row: ChangeRow;
}

export interface ChangeBurst {
  kind: "burst";
  /** The newest row — the sentence and timestamp for the collapsed line. */
  leader: ChangeRow;
  /** Every row in the burst, oldest first, for the expanded view. */
  rows: ChangeRow[];
  /** Earliest "before" / latest "after" across the whole run, per field. */
  changes: Record<string, unknown> | null;
}

export type ChangeFeedItem = ChangeItem | ChangeBurst;

function burstable(row: ChangeRow): boolean {
  // record_hint's `changes` is a decision snapshot ({decision, url, …}),
  // not a before/after pair — mergeDiffs is built for {o,n} entries and
  // would silently mangle it, and Details' record_hint branch (which
  // reads `changes.url`) would then render from garbage. Finds decisions
  // stay out of bursting entirely, matching the digest's own treatment
  // of them as their own kind of news.
  return (
    row.action === "update" &&
    !row.is_sensitive &&
    row.person_id !== null &&
    row.entity_type !== "record_hint"
  );
}

function sameBurst(a: ChangeRow, b: ChangeRow): boolean {
  return (
    burstable(a) &&
    burstable(b) &&
    a.actor_id === b.actor_id &&
    a.person_id === b.person_id &&
    a.entity_type === b.entity_type &&
    // entity_label carries real taxonomy for relation/life_event rows
    // (which relation kind, which event kind) — two edits to the same
    // person's PARTNER relation and PARENT relation must not merge under
    // one relation-kind chip. Always null for person rows, so this never
    // narrows a person burst.
    a.entity_label === b.entity_label
  );
}

/**
 * Fold consecutive rows into bursts. `rows` is newest-first — the order
 * the feed already renders in — and "consecutive" is load-bearing: an
 * insert or an unrelated row in between ends a run rather than being
 * skipped over, so a burst always reads as one uninterrupted stretch of
 * editing rather than "everything Anna touched today, scattered".
 */
export function groupBursts(
  rows: ChangeRow[],
  excludedIds?: ReadonlySet<string>,
): ChangeFeedItem[] {
  const out: ChangeFeedItem[] = [];
  let run: ChangeRow[] = [];

  const flush = () => {
    if (run.length === 0) return;
    if (run.length === 1) {
      out.push({ kind: "single", row: run[0] });
    } else {
      // `run` accumulated newest-first; mergeDiffs wants oldest-first so
      // its "before" and "after" land on the correct ends of the fold.
      const ordered = [...run].reverse();
      out.push({
        kind: "burst",
        leader: run[0],
        rows: ordered,
        changes: mergeDiffs(ordered).changes,
      });
    }
    run = [];
  };

  for (const row of rows) {
    const prev = run[run.length - 1];
    const withinWindow =
      prev !== undefined &&
      new Date(prev.created_at).getTime() -
        new Date(row.created_at).getTime() <=
        BURST_WINDOW_MS;
    if (
      prev &&
      withinWindow &&
      !excludedIds?.has(prev.id) &&
      !excludedIds?.has(row.id) &&
      sameBurst(prev, row)
    ) {
      run.push(row);
    } else {
      flush();
      run = [row];
    }
  }
  flush();

  return out;
}
