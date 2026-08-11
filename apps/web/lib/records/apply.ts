// Turning an approved review plan into writes.
//
// This is the generalisation of AiChatPanel.applyProposal, and it keeps
// that file's one load-bearing property: every branch below goes through
// a surface that already exists and is already covered by RLS, the
// validation schemas and the change log. Nothing here talks to Supabase.
// Nothing here is a second implementation of a rule the drawer also has.
//
// It runs in the USER'S BROWSER, under their session, in all three
// permission modes — including `auto`. "Auto" removes the pause, not the
// permission check: the same actions run, the same policies decide, the
// same change_log rows land, and every one of them is undoable from the
// history feed. An applier that ran server-side with elevated rights
// would be a different feature wearing this one's name.
//
// Order matters and is not negotiable:
//
//   1. persons     — matched ones are already there; created ones are
//                    made in dependency order so each arrives attached
//   2. field values — fill blanks; touch an existing value only where
//                    the reviewer ticked it
//   3. relations   — whatever creation didn't already establish
//   4. life events — they need their person to exist
//   5. the source  — cites everyone the record actually touched
//
// A failure at any step is recorded against that item and the rest
// continues. Half a certificate applied is worth more than none of it,
// and the summary says exactly which half.

import {
  addRelation,
  createLifeEvent,
  createPersonAndLink,
  updateRelationDetails,
  type LifeEventEdits,
  type PersonEdits,
  type RelationDetailField,
  type UpdatePersonResult,
} from "@/app/t/[treeId]/tree/[personId]/actions";
import {
  createStandalonePerson,
  createSourceWithCitations,
} from "@/app/t/[treeId]/records/actions";
import type { ProposedPersonFields } from "@/lib/ai/proposals";
import type { RelationDetails } from "@/lib/validation/schemas";
import type { ApplyMode } from "./ai-settings";
import type {
  PersonSnapshot,
  ReviewPlan,
  ReviewRelationItem,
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
}

/** The three columns the slim tree payload deliberately leaves out. */
interface LazyPersonFields {
  notes?: string | null;
  birthDateRaw?: string | null;
  deathDateRaw?: string | null;
}

interface Resolved {
  personId: string;
  snapshot: PersonSnapshot;
  /** True for a person this run created — nothing else can have moved. */
  fresh: boolean;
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
    const include = mode === "auto" ? item.unambiguous : item.suggestion.kind !== "skip";
    if (!include) {
      persons[item.ref] = { decision: { kind: "skip" }, overwrite: [] };
      continue;
    }
    persons[item.ref] = { decision: item.suggestion, overwrite: [] };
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
  opts?: { onProgress?: (result: ApplyItemResult) => void }
): Promise<ApplySummary> {
  const results: ApplyItemResult[] = [];
  const record = (result: ApplyItemResult) => {
    results.push(result);
    opts?.onProgress?.(result);
  };

  const resolved = new Map<string, Resolved>();
  const itemByRef = new Map(plan.persons.map((i) => [i.ref, i]));
  let treeChanged = false;

  // ── 1a. Matched people are already in the tree ────────────────────

  for (const item of plan.persons) {
    const selection = selections.persons[item.ref];
    if (!selection || selection.decision.kind !== "match") continue;
    const personId = selection.decision.personId;
    const candidate = item.candidates.find((c) => c.personId === personId);
    if (!candidate) {
      // The panel only ever offers ids from this list, so reaching here
      // means the plan and the selections came from different runs.
      record({
        kind: "person_match",
        name: item.displayName,
        status: "failed",
        message: "That person is no longer one of the suggestions.",
      });
      continue;
    }
    resolved.set(item.ref, {
      personId,
      snapshot: candidate.snapshot,
      fresh: false,
    });
    record({ kind: "person_match", name: item.displayName, status: "applied" });
  }

  // ── 1b. Create the rest, attached where possible ──────────────────
  //
  // A new person created through createPersonAndLink arrives with an edge
  // already written, which is both fewer round trips and a smaller window
  // in which a half-applied record has a floating person in it. That only
  // works when one end of a relationship is already resolved, so this
  // sweeps repeatedly: each pass may resolve somebody who unblocks the
  // next. Whoever is still unattached after that gets created standalone
  // — a witness with no link to this family is a real person and dropping
  // them would be the wrong kind of tidy.

  const pending = plan.persons
    .filter((i) => selections.persons[i.ref]?.decision.kind === "create")
    .map((i) => i.ref);

  const keptRelations = selections.relations
    .map((i) => plan.relations[i])
    .filter((r): r is ReviewRelationItem => !!r);
  const consumed = new Set<ReviewRelationItem>();

  /** The anchor a pending ref can hang off, if any relation offers one. */
  function findAnchor(ref: string): {
    relation: ReviewRelationItem;
    anchorId: string;
    role: "parent" | "partner" | "child";
  } | null {
    for (const relation of keptRelations) {
      if (consumed.has(relation)) continue;
      if (relation.kind === "parent_child") {
        // person1 is the CHILD, person2 the PARENT.
        if (relation.person1Ref === ref) {
          const anchor = resolved.get(relation.person2Ref);
          if (anchor) return { relation, anchorId: anchor.personId, role: "child" };
        }
        if (relation.person2Ref === ref) {
          const anchor = resolved.get(relation.person1Ref);
          if (anchor) return { relation, anchorId: anchor.personId, role: "parent" };
        }
      } else {
        const otherRef =
          relation.person1Ref === ref
            ? relation.person2Ref
            : relation.person2Ref === ref
              ? relation.person1Ref
              : null;
        if (otherRef) {
          const anchor = resolved.get(otherRef);
          if (anchor) return { relation, anchorId: anchor.personId, role: "partner" };
        }
      }
    }
    return null;
  }

  async function createOne(ref: string): Promise<boolean> {
    const item = itemByRef.get(ref);
    if (!item) return true; // nothing to do; treat as settled
    const name = item.displayName.trim();
    if (!name || name === "N.N.") {
      record({
        kind: "person_create",
        name: item.displayName,
        status: "skipped",
        message: "No name to create this person under.",
      });
      return true;
    }

    const anchor = findAnchor(ref);
    const result = anchor
      ? await createPersonAndLink(treeId, anchor.anchorId, anchor.role, {
          name,
          gender: item.gender,
        })
      : await createStandalonePerson(treeId, { name, gender: item.gender });

    if (!result.ok) {
      record({
        kind: "person_create",
        name: item.displayName,
        status: "failed",
        message: result.message,
      });
      return true;
    }
    if (anchor) consumed.add(anchor.relation);

    // Both actions answer with the inserted row rather than an id, so the
    // lock token below is the server's own value and not a guess.
    const person = result.person;

    resolved.set(ref, {
      personId: person.id,
      snapshot: {
        name: person.name,
        firstName: person.firstName,
        middleName: "",
        surname: person.surname,
        nickname: "",
        gender: person.gender,
        birthPlace: "",
        deathPlace: "",
        alive: null,
        isPlaceholder: false,
        updatedAt: person.updatedAt,
      },
      fresh: true,
    });
    treeChanged = true;
    record({ kind: "person_create", name: item.displayName, status: "applied" });
    return true;
  }

  // Attached-first: sweep for anyone who can hang off somebody already
  // resolved, and repeat while that keeps working. Only then fall back
  // to standalone creation for whoever is left.
  const outstanding = new Set(pending);
  let progress = true;
  while (progress && outstanding.size > 0) {
    progress = false;
    for (const ref of [...outstanding]) {
      if (!findAnchor(ref)) continue;
      outstanding.delete(ref);
      await createOne(ref);
      progress = true;
    }
  }
  for (const ref of [...outstanding]) {
    outstanding.delete(ref);
    await createOne(ref);
  }

  // ── 2. Field values ───────────────────────────────────────────────

  for (const item of plan.persons) {
    const selection = selections.persons[item.ref];
    const target = resolved.get(item.ref);
    if (!selection || !target) continue;
    if (Object.keys(item.fieldUpdates).length === 0) continue;

    // notes and the raw date encodings are omitted from the slim payload
    // and come from the same lazy endpoint the drawer uses. Reading them
    // rather than sending "" is the difference between an edit and a
    // silent erasure.
    let details: LazyPersonFields | null = null;
    try {
      const res = await fetch(`/api/persons/${target.personId}`, {
        cache: "no-store",
      });
      if (res.ok) {
        details = (await res
          .json()
          .catch(() => null)) as LazyPersonFields | null;
      }
    } catch {
      details = null;
    }
    // A freshly created person has nothing to lose — the row was written
    // by this run and holds only name, parts and gender.
    if (!details && !target.fresh) {
      record({
        kind: "fields",
        name: item.displayName,
        status: "failed",
        message: FAILED_READ,
      });
      continue;
    }

    const current: PersonEdits = {
      name: target.snapshot.name,
      firstName: target.snapshot.firstName,
      middleName: target.snapshot.middleName,
      surname: target.snapshot.surname,
      nickname: target.snapshot.nickname,
      gender: target.snapshot.gender,
      birthDateRaw: details?.birthDateRaw ?? "",
      deathDateRaw: details?.deathDateRaw ?? "",
      birthPlace: target.snapshot.birthPlace,
      deathPlace: target.snapshot.deathPlace,
      alive: target.snapshot.alive,
      notes: details?.notes ?? "",
      isPlaceholder: target.snapshot.isPlaceholder,
    };

    const { edits, changed } = mergeForApply(
      current,
      item.fieldUpdates,
      new Set<string>(selection.overwrite)
    );
    if (!changed) {
      record({ kind: "fields", name: item.displayName, status: "skipped" });
      continue;
    }

    let result: UpdatePersonResult | null = null;
    try {
      const saveRes = await fetch(`/api/persons/${target.personId}/update`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          treeId,
          expectedUpdatedAt: target.snapshot.updatedAt,
          edits,
        }),
      });
      result = (await saveRes.json().catch(() => null)) as UpdatePersonResult | null;
    } catch {
      result = null;
    }

    if (!result || typeof result !== "object" || !("ok" in result)) {
      record({
        kind: "fields",
        name: item.displayName,
        status: "failed",
        message: "The save didn't go through. Nothing was changed.",
      });
      continue;
    }
    if (!result.ok) {
      record({
        kind: "fields",
        name: item.displayName,
        status: "failed",
        message: result.message,
      });
      continue;
    }

    // Keep the lock token current: a later step in this same run could
    // touch the person again, and a stale token would 409 against a
    // change this run just made.
    target.snapshot = {
      ...target.snapshot,
      name: edits.name,
      firstName: edits.firstName,
      middleName: edits.middleName,
      surname: edits.surname,
      nickname: edits.nickname,
      gender: edits.gender,
      birthPlace: edits.birthPlace,
      deathPlace: edits.deathPlace,
      alive: edits.deathDateRaw.trim() ? false : edits.alive,
      updatedAt: result.updatedAt || target.snapshot.updatedAt,
    };
    treeChanged = true;
    record({ kind: "fields", name: item.displayName, status: "applied" });
  }

  // ── 3. Relations ──────────────────────────────────────────────────

  for (const relation of keptRelations) {
    const one = resolved.get(relation.person1Ref);
    const two = resolved.get(relation.person2Ref);
    const label = relationLabel(plan, relation);
    if (!one || !two) {
      record({ kind: "relation", name: label, status: "skipped" });
      continue;
    }

    if (!consumed.has(relation)) {
      const result = await addRelation(
        treeId,
        one.personId,
        two.personId,
        relation.kind === "parent_child" ? "parent_child" : "partner"
      );
      // "That relation already exists" is the desired end state, not a
      // failure — the same record applied twice must be a no-op.
      if (!result.ok && result.error !== "duplicate") {
        record({
          kind: "relation",
          name: label,
          status: "failed",
          message: result.message,
        });
        continue;
      }
      treeChanged = true;
    }

    // The marriage itself, when the record IS the marriage. Non-fatal:
    // the couple are linked either way, and a missing date is a gap
    // somebody can fill from the citation.
    if (
      relation.kind === "partner" &&
      (relation.marriageDateRaw || relation.marriagePlace)
    ) {
      const dirty: RelationDetailField[] = ["relationshipType"];
      if (relation.marriageDateRaw) dirty.push("marriageDateRaw");
      if (relation.marriagePlace) dirty.push("marriagePlace");
      const details: RelationDetails = {
        relationshipType: "married",
        marriageDateRaw: relation.marriageDateRaw,
        marriagePlace: relation.marriagePlace,
        ended: false,
        endDateRaw: "",
        endPlace: "",
      };
      const marriage = await updateRelationDetails(
        treeId,
        one.personId,
        two.personId,
        details,
        dirty
      );
      if (!marriage.ok) {
        record({
          kind: "relation",
          name: label,
          status: "failed",
          message: marriage.message,
        });
        continue;
      }
    }

    record({ kind: "relation", name: label, status: "applied" });
  }

  // ── 4. Life events ────────────────────────────────────────────────

  for (const index of selections.events) {
    const event = plan.events[index];
    if (!event) continue;
    const target = resolved.get(event.personRef);
    const name = itemByRef.get(event.personRef)?.displayName ?? "";
    if (!target) {
      record({ kind: "event", name, status: "skipped" });
      continue;
    }

    const edits: LifeEventEdits = {
      kind: event.eventKind,
      eventDateRaw: event.eventDateRaw,
      eventDateEndRaw: "",
      placeText: event.placeText,
      profession: event.profession,
      residence: event.residence,
      area: "",
      houseNumber: "",
      specification: "",
      ageAtEvent: null,
      isPrimary: false,
      info: event.info,
    };
    const result = await createLifeEvent(treeId, target.personId, edits);
    if (!result.ok) {
      record({ kind: "event", name, status: "failed", message: result.message });
      continue;
    }
    record({ kind: "event", name, status: "applied" });
  }

  // ── 5. The citation ───────────────────────────────────────────────

  const citedIds = [...new Set([...resolved.values()].map((r) => r.personId))];
  let sourceId: string | null = null;
  if (selections.source && citedIds.length > 0) {
    const source = selections.source;
    const result = await createSourceWithCitations(treeId, {
      title: source.title,
      citation: source.citation,
      url: source.url,
      scanId: plan.provenance.kind === "scan" ? plan.provenance.scanId : null,
      personIds: citedIds,
    });
    if (result.ok) sourceId = result.sourceId;
    record({
      kind: "source",
      name: source.title,
      status: result.ok ? "applied" : "failed",
      message: result.ok ? undefined : result.message,
    });
  } else {
    record({ kind: "source", name: selections.source?.title ?? "", status: "skipped" });
  }

  const resolvedMap: Record<string, string> = {};
  for (const [ref, r] of resolved) resolvedMap[ref] = r.personId;

  return {
    results,
    applied: results.filter((r) => r.status === "applied").length,
    skipped: results.filter((r) => r.status === "skipped").length,
    failed: results.filter((r) => r.status === "failed").length,
    resolved: resolvedMap,
    treeChanged,
    sourceId,
  };
}

function relationLabel(plan: ReviewPlan, relation: ReviewRelationItem): string {
  const nameOf = (ref: string) =>
    plan.persons.find((p) => p.ref === ref)?.displayName ?? ref;
  return `${nameOf(relation.person1Ref)} — ${nameOf(relation.person2Ref)}`;
}
