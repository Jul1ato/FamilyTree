// Words for the codes the record pipeline passes around.
//
// The matcher, the mapper and the providers all speak in machine codes —
// "nameExact", "marriage_banns", "father" — precisely so that none of
// them has to know which language the reviewer reads. This is where those
// codes become sentences, once, in the reader's own language.
//
// Person fields go through the change feed's own fieldLabel(), keyed by
// the column name rather than the API name. Reusing it means a conflict
// on a birth date reads with exactly the caption the drawer puts above
// that input and the history feed puts in front of that diff — three
// surfaces, one word.

import type { TranslationFn } from "@/lib/i18n/translations";
import { fieldLabel } from "@/lib/changes/field-labels";
import type { ProposedPersonFields } from "@/lib/ai/proposals";
import type { ApplyMode } from "./ai-settings";
import type { Confidence, PersonRole, RecordType } from "./extraction";
import type { MatchReason } from "./plan";
import type { HintConfidence } from "./hint-display";

/** ProposedPersonFields key → the column the change feed knows it by. */
const FIELD_COLUMNS: Record<keyof ProposedPersonFields, string> = {
  name: "name",
  firstName: "first_name",
  middleName: "middle_name",
  surname: "surname",
  nickname: "nickname",
  gender: "gender",
  birthDateRaw: "birth_date",
  deathDateRaw: "death_date",
  birthPlace: "birth_place",
  deathPlace: "death_place",
  alive: "alive",
  notes: "notes",
};

export function personFieldLabel(
  field: keyof ProposedPersonFields,
  t: TranslationFn
): string {
  return fieldLabel(FIELD_COLUMNS[field] ?? String(field), t);
}

export function recordTypeLabel(type: RecordType, t: TranslationFn): string {
  switch (type) {
    case "birth": return t("recTypeBirth");
    case "baptism": return t("recTypeBaptism");
    case "marriage": return t("recTypeMarriage");
    case "marriage_banns": return t("recTypeMarriageBanns");
    case "death": return t("recTypeDeath");
    case "burial": return t("recTypeBurial");
    case "census": return t("recTypeCensus");
    case "residence": return t("recTypeResidence");
    case "military": return t("recTypeMilitary");
    case "notarial": return t("recTypeNotarial");
    default: return t("recTypeOther");
  }
}

export function personRoleLabel(role: PersonRole, t: TranslationFn): string {
  switch (role) {
    case "subject": return t("recRoleSubject");
    case "child": return t("recRoleChild");
    case "father": return t("recRoleFather");
    case "mother": return t("recRoleMother");
    case "bride": return t("recRoleBride");
    case "groom": return t("recRoleGroom");
    case "partner": return t("recRolePartner");
    case "deceased": return t("recRoleDeceased");
    case "witness": return t("recRoleWitness");
    case "informant": return t("recRoleInformant");
    default: return t("recRoleOther");
  }
}

export function confidenceLabel(c: Confidence, t: TranslationFn): string {
  switch (c) {
    case "high": return t("recConfidenceHigh");
    case "medium": return t("recConfidenceMedium");
    default: return t("recConfidenceLow");
  }
}

export function matchReasonLabel(reason: MatchReason, t: TranslationFn): string {
  switch (reason) {
    case "nameExact": return t("recWhyNameExact");
    case "surname": return t("recWhySurname");
    case "firstName": return t("recWhyFirstName");
    case "firstNamePrefix": return t("recWhyFirstNamePrefix");
    case "birthYearExact": return t("recWhyBirthYearExact");
    case "birthYearClose": return t("recWhyBirthYearClose");
    case "deathYearExact": return t("recWhyDeathYearExact");
    case "deathYearClose": return t("recWhyDeathYearClose");
    case "birthPlace": return t("recWhyBirthPlace");
    default: return t("recWhyDeathPlace");
  }
}

export function applyModeLabel(mode: ApplyMode, t: TranslationFn): string {
  switch (mode) {
    case "confirm_each": return t("recModeConfirmEach");
    case "auto": return t("recModeAuto");
    default: return t("recModeReview");
  }
}

export function applyModeDescription(mode: ApplyMode, t: TranslationFn): string {
  switch (mode) {
    case "confirm_each": return t("recModeConfirmEachDesc");
    case "auto": return t("recModeAutoDesc");
    default: return t("recModeReviewDesc");
  }
}

/** "Like Claude Code's manual approve" — the sentence that makes it click. */
export function applyModeAnalogy(mode: ApplyMode, t: TranslationFn): string {
  switch (mode) {
    case "confirm_each": return t("recModeConfirmEachLike");
    case "auto": return t("recModeAutoLike");
    default: return t("recModeReviewLike");
  }
}

// ─── Vondsten confidence ────────────────────────────────────────────────
//
// Worded, not the raw 0-100 score: "65" tells a reviewer nothing about
// whether to trust it, "Good match" does. Kept as three functions rather
// than one lookup object for the same reason matchReasonLabel is — a
// switch surfaces a missing case at the call site, an object silently
// returns undefined.

export function hintConfidenceLabel(c: HintConfidence, t: TranslationFn): string {
  switch (c) {
    case "strong": return t("findsConfidenceStrong");
    case "good": return t("findsConfidenceGood");
    case "possible": return t("findsConfidencePossible");
    default: return t("findsConfidenceWeak");
  }
}

export function hintConfidenceTitle(c: HintConfidence, t: TranslationFn): string {
  switch (c) {
    case "strong": return t("findsConfidenceStrongHint");
    case "good": return t("findsConfidenceGoodHint");
    case "possible": return t("findsConfidencePossibleHint");
    default: return t("findsConfidenceWeakHint");
  }
}

/** Emerald here is earned, not decorative: "strong" means the record's
 *  own place lines up with what the tree already has on file, not an AI
 *  guess — the one hint badge allowed to borrow the app's success color. */
export function hintConfidenceClasses(c: HintConfidence): string {
  switch (c) {
    case "strong": return "bg-emerald-100 text-emerald-900";
    case "weak": return "bg-amber-100 text-amber-900";
    default: return "bg-neutral-100 text-neutral-600";
  }
}

export function providerLabel(provider: string, t: TranslationFn): string {
  switch (provider) {
    case "openarch": return t("recProviderOpenarch");
    case "wikitree": return t("recProviderWikitree");
    case "websearch": return t("recProviderWebsearch");
    default: return t("recProviderScan");
  }
}

// ─── Weerzien ──────────────────────────────────────────────────────────
//
// Same switch-on-a-string shape as providerLabel above rather than a
// lookup object: the compiler cannot check that an object's keys cover a
// union imported from another module, and a missing rung would render as
// `undefined` in a settings popup nobody looks at twice.

export function reunionVoiceLabel(voice: string, t: TranslationFn): string {
  switch (voice) {
    case "off": return t("recReunionVoiceOff");
    case "elevenlabs": return t("recReunionVoiceElevenlabs");
    default: return t("recReunionVoiceBrowser");
  }
}

export function reunionFaceLabel(face: string, t: TranslationFn): string {
  switch (face) {
    case "stream": return t("recReunionFaceStream");
    case "model3d": return t("recReunionFaceModel3d");
    default: return t("recReunionFacePortrait");
  }
}
