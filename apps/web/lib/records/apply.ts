// Explicitly approved record changes are committed atomically by the authenticated API.
// The database rechecks current versions, dependencies, permissions and citations.

import type { PersonEdits } from "@/app/t/[treeId]/tree/[personId]/actions";
import type { ProposedPersonFields } from "@/lib/ai/proposals";
import type { ApplyMode } from "./ai-settings";
import type {
  ReviewPlan,
  ReviewSource,
} from "./plan";

// ── What the reviewer decided ────────────────────────────────────────

export interface PersonSelection {
  /** The reviewer's final answer, which may differ from the suggestion. */
  decision:
    | { kind: "match"; personId: string }
    | { kind: "create" }
    | { kind: "skip" };
  /**
   * Fields the reviewer explicitly allowed the record to overwrite.
   * Everything else is fill-blanks-only. Empty by default, in every mode.
   */
  overwrite: Array<keyof ProposedPersonFields>;
}

export interface ApplySelections {
  /** Keyed by the item's ref. A ref with no entry is skipped. */
  persons: Record<string, PersonSelection>;
  /** Indexes into plan.relations the reviewer kept. */
  relations: number[];
  /** Indexes into plan.events the reviewer kept. */
  events: number[];
  /** Null when the reviewer chose not to write a citation. */
  source: ReviewSource | null;
}

// ── What happened ────────────────────────────────────────────────────

export type ApplyItemKind =
  | "person_create"
  | "person_match"
  | "fields"
  | "relation"
  | "event"
  | "source";

export interface ApplyItemResult {
  kind: ApplyItemKind;
  /** Person or record name, for the summary line. Not a write target. */
  name: string;
  status: "applied" | "skipped" | "failed";
  /** Set on failure. Server-side wording, already in a human sentence. */
  message?: string;
}

export interface ApplySummary {
  results: ApplyItemResult[];
  applied: number;
  skipped: number;
  failed: number;
  /** ref → person id, so the panel can link to what it just made. */
  resolved: Record<string, string>;
  /** True when a person row was created or changed — the canvas is stale. */
  treeChanged: boolean;
  /** The citation this run wrote, if it wrote one — a hint accept needs
   *  this id to record what it was resolved with. */
  sourceId: string | null;
  hintId?: string | null;
}

// ── Defaults per permission mode ─────────────────────────────────────

/**
 * The selections a panel starts from.
 *
 * `review` and `confirm_each` differ in how they ASK, not in what they
 * propose: both start from the matcher's suggestion for every person and
 * every relation and event kept. `auto` starts from the unambiguous
 * subset only — and, because relations and events name people, drops any
 * of those whose people did not survive that filter. An event applied to
 * a person nobody confirmed is exactly the silent damage the mode is
 * supposed to be too careful for.
 */
export function defaultSelections(
  plan: ReviewPlan,
  mode: ApplyMode
): ApplySelections {
  const persons: Record<string, PersonSelection> = {};
  const usable = new Set<string>();

  for (const item of plan.persons) {
    const include = item.suggestion.kind !== "skip" && item.suggestion.kind !== "unresolved" && (mode !== "auto" || item.unambiguous);
    if (!include) {
      persons[item.ref] = { decision: { kind: "skip" }, overwrite: [] };
      continue;
    }
    persons[item.ref] = { decision: item.suggestion.kind === "unresolved" ? { kind: "skip" } : item.suggestion, overwrite: [] };
    usable.add(item.ref);
  }

  const relations: number[] = [];
  plan.relations.forEach((r, i) => {
    if (usable.has(r.person1Ref) && usable.has(r.person2Ref)) relations.push(i);
  });

  const events: number[] = [];
  plan.events.forEach((e, i) => {
    if (usable.has(e.personRef)) events.push(i);
  });

  return {
    persons,
    relations,
    events,
    // A citation with nobody on it would be a source row nothing points
    // at — noise in the archive rather than evidence.
    source: usable.size > 0 ? plan.source : null,
  };
}

/** How many items `auto` would act on. Drives the panel's summary line. */
export function autoApplicableCount(plan: ReviewPlan): number {
  return plan.persons.filter((p) => p.unambiguous).length;
}

// ── Merging fields ───────────────────────────────────────────────────

const MERGEABLE_TEXT_FIELDS = [
  "name",
  "firstName",
  "middleName",
  "surname",
  "nickname",
  "birthDateRaw",
  "deathDateRaw",
  "birthPlace",
  "deathPlace",
  "notes",
] as const;

/**
 * Fill blanks; overwrite only what was ticked.
 *
 * @returns the merged edits and whether anything actually changed. A
 *   PATCH that changes nothing still costs a round trip, a change_log
 *   evaluation and an updated_at bump that invalidates somebody else's
 *   open drawer, so "nothing to do" is worth detecting.
 */
export function mergeForApply(
  current: PersonEdits,
  fields: ProposedPersonFields,
  overwrite: ReadonlySet<string>
): { edits: PersonEdits; changed: boolean } {
  const edits: PersonEdits = { ...current };
  let changed = false;

  for (const key of MERGEABLE_TEXT_FIELDS) {
    const proposed = fields[key];
    if (typeof proposed !== "string" || !proposed.trim()) continue;
    const existing = (current[key] ?? "").trim();
    if (existing && !overwrite.has(key)) continue;
    if (existing === proposed) continue;
    edits[key] = proposed;
    changed = true;
  }

  if (fields.gender && fields.gender !== "X") {
    // X in the tree means "nobody recorded it", so it counts as blank.
    if ((current.gender === "X" || overwrite.has("gender")) && current.gender !== fields.gender) {
      edits.gender = fields.gender;
      changed = true;
    }
  }

  // alive is only ever proposed as `false`, and only alongside a death
  // date. Deceased is not a field to be careful about overwriting — the
  // server forces it from the death date anyway — but a person already
  // recorded as deceased needs no write.
  if (fields.alive === false && current.alive !== false) {
    edits.alive = false;
    changed = true;
  }

  return { edits, changed };
}

// ── The applier ──────────────────────────────────────────────────────

const FAILED_READ = "Couldn't read the current values. Nothing was changed.";

export async function applyReviewPlan(
  treeId: string,
  plan: ReviewPlan,
  selections: ApplySelections,
  opts?: { onProgress?: (result: ApplyItemResult) => void; draftId?: string; hintId?: string }
): Promise<ApplySummary> {
  try {
    const response = await fetch(`/api/trees/${treeId}/records/approve`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ plan, selections, draftId: opts?.draftId, hintId: opts?.hintId }),
    });
    const body = await response.json();
    if (!response.ok || !body.ok) throw new Error(body.error || "approval_failed");
    const summary = body.summary as ApplySummary;
    summary.results.forEach(item => opts?.onProgress?.(item));
    return summary;
  } catch (error) {
    const failure: ApplyItemResult = { kind: "source", name: plan.source.title, status: "failed",
      message: error instanceof Error ? error.message : "approval_failed" };
    opts?.onProgress?.(failure);
    return { results: [failure], applied: 0, skipped: 0, failed: 1, resolved: {}, treeChanged: false, sourceId: null };
  }
}
