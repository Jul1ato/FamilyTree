// "Anna updated Jan" — the one place a change_log row becomes a sentence.
//
// The feed renders the same sentence with links and bold names spliced
// in, so what lives here is the *template* (with {actor}/{person}/
// {related}/{label} tokens still in it) plus a plain-text filler for
// callers that have nowhere to put a React node — currently the weekly
// digest email, which renders on a cron with no browser.
//
// Keeping one switch means a new entity type can never read correctly in
// the feed and wrongly in the mail.

import type { TranslationFn } from "@/lib/i18n/translations";
import { eventKindLabel } from "./field-labels";
import type { ChangeRow } from "./types";

/**
 * The translated sentence for a row, tokens intact.
 *
 * Every branch returns a template rather than a finished string because
 * Dutch puts the verb at the end — the caller decides what {actor} and
 * {person} are made of, not this function.
 */
export function sentenceTemplate(row: ChangeRow, t: TranslationFn): string {
  const { entity_type: type, action } = row;

  if (type === "medical_condition") {
    if (action === "insert") return t("changesMedicalAdded");
    if (action === "delete") return t("changesMedicalRemoved");
    return t("changesMedicalUpdated");
  }
  // Only owners and admins ever receive these rows — list_tree_changes
  // (0047) drops them for everyone else, because "added a document to
  // Anna" is itself the medical fact. The sentence therefore never names
  // the file, only that something was attached.
  if (type === "medical_document") {
    if (action === "insert") return t("changesMedDocAdded");
    if (action === "delete") return t("changesMedDocRemoved");
    return t("changesMedDocUpdated");
  }
  // Written directly by the importer (trees/import/actions.ts), not by
  // the 0047 trigger — the import runs service-role, which the trigger
  // skips on purpose. Live data, despite having no trigger behind it.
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
  if (type === "record_hint") {
    const decision = (row.changes as { decision?: string } | null)?.decision;
    // A record with no eventtype/eventplace/archive worth quoting drops
    // the parenthetical, same "vague" call life_event makes above.
    const vague = !hintFindLabel(row);
    if (decision === "accepted") {
      return vague ? t("changesHintAcceptedPlain") : t("changesHintAccepted");
    }
    if (decision === "dismissed") {
      return vague ? t("changesHintDismissedPlain") : t("changesHintDismissed");
    }
    if (decision === "restored") {
      return vague ? t("changesHintRestoredPlain") : t("changesHintRestored");
    }
    return t("changesGeneric");
  }
  return t("changesGeneric");
}

/**
 * "Geboorte, 's-Gravenhage (AlleFriezen)" — the {label} slot for a
 * record_hint row, built entirely from the write-time snapshot in
 * `changes` (decideHint/restoreHint's own copy of the hint's summary at
 * the moment of decision) rather than a live join back to record_hints,
 * so the sentence still reads correctly after the hint moves on or is
 * decided again.
 */
function hintFindLabel(row: ChangeRow): string {
  const c = row.changes as { eventplace?: string; archive?: string } | null;
  const head = [row.entity_label, c?.eventplace].filter(Boolean).join(", ");
  const archive = c?.archive || "";
  if (head && archive) return `${head} (${archive})`;
  return head || archive;
}

/**
 * How the actor is named. actor_name is a write-time snapshot, so a
 * member who has since renamed themselves still reads under the name
 * they edited as; actor_id outliving the name means the account is
 * simply unresolvable, while losing both means the account is gone.
 */
export function actorName(row: ChangeRow, t: TranslationFn): string {
  if (row.is_self) return t("changesYou");
  if (row.actor_name) return row.actor_name;
  return row.actor_id ? t("changesSomeone") : t("changesFormerMember");
}

/** The label spliced into the {label} slot — life events and record_hint
 *  decisions are the only rows that have one. */
export function sentenceLabel(row: ChangeRow, t: TranslationFn): string {
  if (row.entity_type === "life_event") return eventKindLabel(row.entity_label, t);
  if (row.entity_type === "record_hint") return hintFindLabel(row);
  return "";
}

/**
 * The finished sentence as plain text. Mirrors the feed's `fill()`, which
 * substitutes React nodes into the same template — same regex, same
 * fallback of leaving an unknown token alone rather than printing
 * "undefined" into someone's inbox.
 */
export function changeSentence(row: ChangeRow, t: TranslationFn): string {
  const values: Record<string, string> = {
    actor: actorName(row, t),
    person: row.person_name || t("unnamed"),
    related: row.related_person_name || t("unnamed"),
    label: sentenceLabel(row, t),
  };
  return sentenceTemplate(row, t).replace(/\{(\w+)\}/g, (whole, key: string) =>
    key in values ? values[key] : whole
  );
}
