import { z } from "zod";

export const ROLE_ENUM = z.enum(["viewer", "editor", "admin"]);
export type ValidRole = z.infer<typeof ROLE_ENUM>;

export const PersonEditsSchema = z.object({
  name:          z.string().max(200),
  firstName:     z.string().max(100),
  middleName:    z.string().max(100),
  surname:       z.string().max(100),
  nickname:      z.string().max(100),
  gender:        z.enum(["M", "V", "X"]),
  birthDateRaw:  z.string().max(50),
  deathDateRaw:  z.string().max(50),
  birthPlace:    z.string().max(200),
  deathPlace:    z.string().max(200),
  alive:         z.boolean().nullable(),
  notes:         z.string().max(10_000),
  isPlaceholder: z.boolean(),
  // Optional because editors don't send it. Server-side we additionally
  // gate the write on can_manage_privacy (owner/admin only).
  hidden:        z.boolean().optional(),
});

export const CreatePersonSchema = z.object({
  name:   z.string().min(1).max(200),
  gender: z.enum(["M", "V", "X"]),
});

// Mirrors the `event_kind` Postgres enum from migration 0023, extended
// by 0046. Keep these in lockstep — the server cast to event_kind will
// reject anything else.
export const LIFE_EVENT_KIND_ENUM = z.enum([
  "baptism",
  "burial",
  "cremation",
  "profession",
  "residence",
  "marriage_banns",
  "church_wedding",
  "divorce",
  "witness_baptism",
  "marriage_witness",
  "stillborn",
  "death_circumstance",
  "alias",
  "origin",
  "other",
]);
export type LifeEventKind = z.infer<typeof LIFE_EVENT_KIND_ENUM>;

export const LifeEventEditsSchema = z.object({
  kind:            LIFE_EVENT_KIND_ENUM,
  eventDateRaw:    z.string().max(50),
  eventDateEndRaw: z.string().max(50),
  // Single freetext input. The server resolves it against `places` —
  // an exact (case-insensitive) name match within the tree sets place_id
  // and clears place_text; otherwise place_id is cleared and place_text
  // is stored as-is.
  placeText:       z.string().max(200),
  profession:      z.string().max(200),
  residence:       z.string().max(200),
  area:            z.string().max(200),
  houseNumber:     z.string().max(50),
  specification:   z.string().max(200),
  ageAtEvent:      z.number().int().min(0).max(150).nullable(),
  isPrimary:       z.boolean(),
  info:            z.string().max(2000),
});

// Mirrors the `medical_category` Postgres enum from migration 0038.
// Keep these in lockstep — the server cast to medical_category will
// reject anything else. Adding a category later needs its own
// migration (`alter type ... add value`) plus matching edits here,
// in categoryLabel (MedicalSection.tsx), and both i18n dictionaries.
export const MEDICAL_CATEGORY_ENUM = z.enum([
  "cardiovascular",
  "cancer",
  "metabolic",
  "neurological",
  "mental_health",
  "autoimmune",
  "respiratory",
  "genetic",
  "other",
]);
export type MedicalCategory = z.infer<typeof MEDICAL_CATEGORY_ENUM>;

export const MedicalConditionEditsSchema = z.object({
  category:      MEDICAL_CATEGORY_ENUM,
  // trim() before min(1): the write path trims too, so validating the
  // untrimmed value let "   " through and stored a nameless condition
  // that renders as a blank row in the drawer and the health report.
  conditionName: z.string().trim().min(1).max(200),
  onsetAge:      z.number().int().min(0).max(150).nullable(),
  onsetDate:     z.string().regex(/^(\d{4}(-\d{2}){0,2})?$/),
  notes:         z.string().max(2000),
});

// Gallery photo metadata. Neither field is required — a photo with no
// caption is still a photo — and dateTaken is deliberately free text
// rather than a date: real captions read "summer 1952", "before the
// war", "1930s", and an ISO input would force the uploader to invent
// precision the photo doesn't have.
export const PersonPhotoEditsSchema = z.object({
  caption:   z.string().max(500),
  dateTaken: z.string().max(100),
});

// Medical document metadata. Only the title is editable — the file name,
// type and size are properties of the uploaded bytes, and the bytes are
// never replaced in place (a new version is a new document).
export const MedicalDocumentEditsSchema = z.object({
  title: z.string().max(200),
});

export const CreateInviteSchema = z.object({
  treeId: z.string().uuid(),
  role:   ROLE_ENUM,
  // Optional: pin the invite to one email — only that account can accept.
  invitedEmail: z.email().max(320).optional(),
});

export const ChangeMemberRoleSchema = z.object({
  treeId:  z.string().uuid(),
  userId:  z.string().uuid(),
  newRole: ROLE_ENUM,
});

// Mirrors the viewer's five FilterModes verbatim (pedigree-v3's own
// type is the source of truth for the values; duplicated here because
// zod enums can't be built from a TS type at runtime).
export const SHARE_MODE_ENUM = z.enum([
  "everyone",
  "extended",
  "strict-lineage",
  "production",
  "branch",
]);

export const SHARE_EXPIRY_ENUM = z.enum(["1w", "1m", "1y"]);

export const CreateBranchShareSchema = z.object({
  treeId:        z.string().uuid(),
  rootPersonId:  z.string().uuid(),
  mode:          SHARE_MODE_ENUM,
  gensUp:        z.number().int().min(1).max(19),
  gensDown:      z.number().int().min(1).max(6),
  showNotes:     z.boolean(),
  showPhotos:    z.boolean(),
  hideLiving:    z.boolean(),
  yearOnlyDates: z.boolean(),
  // Absent/blank means no password — kept optional rather than
  // nullable so a plain omitted field behaves the same as "".
  password:      z.string().min(4).max(72).optional(),
  expiresIn:     SHARE_EXPIRY_ENUM.nullish(),
});

export const ShareEmailSchema = z.object({
  treeId:  z.string().uuid(),
  shareId: z.string().uuid(),
  email:   z.email().max(320),
});

export const TreeImportSchema = z.object({
  name: z.string().min(1).max(200),
});

export const RequestAccessSchema = z.object({
  treeId: z.string().uuid(),
});

// Dates typed in the app. DateInput emits ISO YYYY[-MM[-DD]]; the older
// free-text inputs emit DD-MM-YYYY. `decode_haza_date` has accepted ISO
// since migration 0036, so both round-trip through the raw column.
//
// The divorce field used to be a bare year input validated with
// /^(\d{4}|\d{2}-\d{2}-\d{4})$/. Widening it is what lets the divorce
// form use the same day/month/year DateInput as every other date.
export const FLEX_DATE_RE = /^(\d{4}(-\d{2}){0,2}|\d{2}-\d{2}-\d{4})$/;

// The /start onboarding wizard's per-person form — root, parents,
// grandparents. Lighter than PersonEditsSchema (no middleName, nickname,
// notes, isPlaceholder, hidden: none of those are asked during
// onboarding) but the date fields share FLEX_DATE_RE with the drawer so
// DateInput's ISO output validates the same way everywhere.
export const WizardPersonSchema = z.object({
  firstName:    z.string().trim().min(1).max(100),
  surname:      z.string().max(100),
  gender:       z.enum(["M", "V", "X"]),
  birthDateRaw: z.string().regex(FLEX_DATE_RE).or(z.literal("")),
  deathDateRaw: z.string().regex(FLEX_DATE_RE).or(z.literal("")),
  alive:        z.boolean().nullable(),
  birthPlace:   z.string().max(200),
});
export type WizardPersonInput = z.infer<typeof WizardPersonSchema>;

// Mirrors the `partner_relationship_type` Postgres enum from migration
// 0043. Keep in lockstep with lib/tree/types.ts and both i18n
// dictionaries; adding a value later needs its own migration
// (`alter type ... add value`).
export const PARTNER_RELATIONSHIP_TYPE_ENUM = z.enum([
  "married",
  "church_married",
  "betrothed",
  "partnership",
  "living_together",
  "lat",
  "extramarital",
  "other",
]);
export type PartnerRelationshipType = z.infer<typeof PARTNER_RELATIONSHIP_TYPE_ENUM>;

// Marking a partner relation as ended (divorce/separation) — see
// migrations 0037 (date) and 0044 (place). Both are optional: grandpa's
// two-click flow is "mark it, save" with neither filled in.
export const RelationEndedSchema = z.object({
  ended:       z.boolean(),
  endDateRaw:  z.string().regex(FLEX_DATE_RE).optional(),
  endPlace:    z.string().max(200).optional(),
});

// The full relation editor. Every field is optional-by-nullability
// rather than optional-by-absence: the server tracks which ones the
// form actually touched via a separate `dirty` set, so an untouched
// Haza-packed marriage_date_raw is never rewritten as ISO.
export const RelationDetailsSchema = z.object({
  relationshipType: PARTNER_RELATIONSHIP_TYPE_ENUM.nullable(),
  marriageDateRaw:  z.string().regex(FLEX_DATE_RE).or(z.literal("")),
  marriagePlace:    z.string().max(200),
  ended:            z.boolean(),
  endDateRaw:       z.string().regex(FLEX_DATE_RE).or(z.literal("")),
  endPlace:         z.string().max(200),
});
export type RelationDetails = z.infer<typeof RelationDetailsSchema>;

// Per-tree email settings — the form on /t/<id>/settings/emails. Mirrors
// the check constraints in migration 0058; the database is the real
// enforcement, this is what turns a bad request into a message rather
// than a 400 from PostgREST.
//
// ROLE_ENUM above is the *invitable* roles and deliberately excludes
// 'owner' — an audience, unlike an invitation, can include them.
export const TREE_ROLE_ENUM = z.enum(["owner", "admin", "editor", "viewer"]);
export const DIGEST_FREQUENCY_ENUM = z.enum([
  "off",
  "daily",
  "weekly",
  "biweekly",
  "monthly",
]);
// No 'daily': one story is one model call per tree per locale.
export const STORY_FREQUENCY_ENUM = z.enum([
  "off",
  "weekly",
  "biweekly",
  "monthly",
]);

export const TreeEmailSettingsSchema = z.object({
  digestFrequency: DIGEST_FREQUENCY_ENUM,
  storyFrequency:  STORY_FREQUENCY_ENUM,
  // At least one role, always. "Send this to nobody" is expressible —
  // and visible on the page — as frequency 'off'; an empty audience
  // would be a second, silent way to say it that still reads as "on".
  digestRoles:     z.array(TREE_ROLE_ENUM).min(1).max(4),
  storyRoles:      z.array(TREE_ROLE_ENUM).min(1).max(4),
});
export type TreeEmailSettingsInput = z.infer<typeof TreeEmailSettingsSchema>;

// ─── Records: scans, citations, AI settings (migration 0059) ──────────

// Per-tree AI settings — the admin section of the chat composer's mode
// popup. Mirrors the check constraints in 0059; the database is the
// enforcement, this turns a bad request into a sentence instead of a
// PostgREST error code.
//
// Unlike the email audiences, an EMPTY provider list is valid: "don't
// search anything outside this tree" is a real answer, and the only way
// to express it.
export const APPLY_MODE_ENUM = z.enum(["review", "confirm_each", "auto"]);
export const PROVIDER_ID_ENUM = z.enum(["openarch", "wikitree", "websearch"]);
// Weerzien (0068). Enums mirrored from the CHECK constraints, same as
// above; REUNION_VOICES / REUNION_FACES in lib/records/ai-settings.ts is
// the third copy and the one the UI iterates. All three move together.
export const REUNION_VOICE_ENUM = z.enum(["off", "browser", "elevenlabs"]);
export const REUNION_FACE_ENUM = z.enum(["portrait", "stream", "model3d"]);

export const TreeAiSettingsSchema = z.object({
  applyMode:        APPLY_MODE_ENUM,
  enabledProviders: z.array(PROVIDER_ID_ENUM).max(8),
  hintsEnabled:     z.boolean(),
  reunionEnabled:   z.boolean(),
  reunionVoice:     REUNION_VOICE_ENUM,
  reunionFace:      REUNION_FACE_ENUM,
  colorizeEnabled:  z.boolean(),
});
export type TreeAiSettingsInput = z.infer<typeof TreeAiSettingsSchema>;

// A citation written from a reviewed record. `url` is the permalink at
// the provider, empty for a scan the family holds themselves; the column
// caps at 2048 characters and so does this.
//
// personIds is capped well above any real certificate (a marriage record
// with two spouses, four parents and four witnesses is ten) but far below
// anything that could turn one approval into a tree-wide write.
export const CreateSourceSchema = z.object({
  title:     z.string().max(300),
  citation:  z.string().max(2000),
  url:       z.string().max(2048),
  scanId:    z.string().uuid().nullable(),
  personIds: z.array(z.string().uuid()).min(1).max(40),
});
export type CreateSourceInput = z.infer<typeof CreateSourceSchema>;
