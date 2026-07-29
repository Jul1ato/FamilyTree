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

// Mirrors the `event_kind` Postgres enum from migration 0023. Keep these
// in lockstep — the server cast to event_kind will reject anything else.
export const LIFE_EVENT_KIND_ENUM = z.enum([
  "baptism",
  "burial",
  "cremation",
  "profession",
  "residence",
  "marriage_banns",
  "divorce",
  "witness_baptism",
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
  conditionName: z.string().min(1).max(200),
  onsetAge:      z.number().int().min(0).max(150).nullable(),
  onsetDate:     z.string().regex(/^(\d{4}(-\d{2}){0,2})?$/),
  notes:         z.string().max(2000),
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

export const TreeImportSchema = z.object({
  name: z.string().min(1).max(200),
});

export const RequestAccessSchema = z.object({
  treeId: z.string().uuid(),
});

// Marking a partner relation as ended (divorce/separation) — see
// migration 0037. endDateRaw accepts the same plain formats the
// person date inputs already use; omitted/empty means "date unknown".
export const RelationEndedSchema = z.object({
  ended:       z.boolean(),
  endDateRaw:  z.string().regex(/^(\d{4}|\d{2}-\d{2}-\d{4})$/).optional(),
});
