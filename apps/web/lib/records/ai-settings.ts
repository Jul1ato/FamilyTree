// What a tree has decided about the AI's reach: how much it may apply on
// its own, and which outside services it may ask about the family.
//
// One row per tree in tree_ai_settings (0059); an absent row means the
// defaults below, which are the cautious ones. Parsed here rather than at
// each call site so the settings page, the review panel and the enrich
// route all agree about what a row this build doesn't fully understand
// means — and they fail towards *less* AI, never more. That is the
// opposite of the email settings, which fail towards the mailing a family
// asked for; here the unknown value is the one to be careful with.
//
// No server-only import: the review panel needs the apply modes too.

import type { SupabaseClient } from "@supabase/supabase-js";

// ── Apply modes ──────────────────────────────────────────────────────
//
// Modelled on Claude Code's permission modes, and named in the UI the way
// people already know them:
//
//   confirm_each  manual approve   — ask about every single change
//   review        plan mode        — show everything, approve once
//   auto          bypass           — apply the unambiguous part directly
//
// The tree's value is both the DEFAULT and the CEILING. A reviewer may
// always move to a more cautious mode for their own session; nobody may
// move past what the tree allows, and 'auto' is simply not offered when
// the tree hasn't enabled it.

export const APPLY_MODES = ["confirm_each", "review", "auto"] as const;
export type ApplyMode = (typeof APPLY_MODES)[number];

/** Most cautious first. Index = how much the mode is trusted with. */
const MODE_RANK: Record<ApplyMode, number> = {
  confirm_each: 0,
  review: 1,
  auto: 2,
};

/**
 * The modes a reviewer may choose given their tree's ceiling. Always at
 * least one, always includes the ceiling itself.
 */
export function allowedModes(ceiling: ApplyMode): ApplyMode[] {
  return APPLY_MODES.filter((m) => MODE_RANK[m] <= MODE_RANK[ceiling]);
}

/** Clamp a requested mode to the tree's ceiling. */
export function clampMode(requested: ApplyMode, ceiling: ApplyMode): ApplyMode {
  return MODE_RANK[requested] <= MODE_RANK[ceiling] ? requested : ceiling;
}

export function asApplyMode(v: unknown): ApplyMode | null {
  return APPLY_MODES.includes(v as ApplyMode) ? (v as ApplyMode) : null;
}

// ── Providers ────────────────────────────────────────────────────────
//
// Ids, not URLs: the registry in lib/records/providers decides what each
// one actually calls, and whether it is configured at all. A tree that
// enables a provider whose key is unset simply never sees it offered.

export const PROVIDER_IDS = ["openarch", "wikitree", "websearch"] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

/**
 * Web search is off by default and stays that way until somebody turns it
 * on deliberately. The other two query genealogy indexes with a surname
 * and a year; web search sends a family's names to a general search
 * engine, which is a different kind of decision.
 */
export const DEFAULT_PROVIDERS: ProviderId[] = ["openarch", "wikitree"];

export function normalizeProviders(v: unknown): ProviderId[] {
  if (!Array.isArray(v)) return [];
  const present = new Set(v);
  // Fixed order so the stored array reads the same way the checkboxes do.
  return PROVIDER_IDS.filter((id) => present.has(id));
}

// ── Weerzien / Reunion ───────────────────────────────────────────────
//
// Two enums rather than four booleans, because the options are a ladder
// and only one rung can be active: a tree is on browser speech OR on
// ElevenLabs, showing the living portrait OR a D-ID stream. Booleans
// would make "both" representable, and "both" has no meaning.
//
// Order matters below: the FIRST entry of each list is the free, local
// option, and aiSettingsFromRow falls back to it when it meets a value it
// doesn't understand. A future build that adds a rung must add it to the
// end, so an old build reading a new row degrades to something cheap
// rather than to something billable.

export const REUNION_VOICES = ["browser", "off", "elevenlabs"] as const;
export type ReunionVoice = (typeof REUNION_VOICES)[number];

export const REUNION_FACES = ["portrait", "stream", "model3d"] as const;
export type ReunionFace = (typeof REUNION_FACES)[number];

function asReunionVoice(v: unknown): ReunionVoice | null {
  return REUNION_VOICES.includes(v as ReunionVoice) ? (v as ReunionVoice) : null;
}
function asReunionFace(v: unknown): ReunionFace | null {
  return REUNION_FACES.includes(v as ReunionFace) ? (v as ReunionFace) : null;
}

// ── The row ──────────────────────────────────────────────────────────

export interface TreeAiSettings {
  applyMode: ApplyMode;
  enabledProviders: ProviderId[];
  /** The nightly background scan (Vondsten) — separate from on-demand
   *  search, which enabledProviders alone already gates. Defaults on:
   *  the same name+birthyear-only, deceased-only privacy story the
   *  on-demand search already has, just running in the background. */
  hintsEnabled: boolean;
  /** Weerzien: may members open a portrayal of someone who has died?
   *  Defaults on — the same cost class as the chat, which is also on,
   *  and the per-user daily limiter is the money guard, not this flag. */
  reunionEnabled: boolean;
  /** 'browser' is free and local; 'elevenlabs' bills per character. */
  reunionVoice: ReunionVoice;
  /** 'portrait' is free and local; 'stream' sends the photo to D-ID. */
  reunionFace: ReunionFace;
  /** Sends a photo to Replicate to be colorized. Opt-in. */
  colorizeEnabled: boolean;
}

export const TREE_AI_DEFAULTS: TreeAiSettings = {
  applyMode: "review",
  enabledProviders: [...DEFAULT_PROVIDERS],
  hintsEnabled: true,
  reunionEnabled: true,
  reunionVoice: "browser",
  reunionFace: "portrait",
  colorizeEnabled: false,
};

export interface TreeAiSettingsRow {
  tree_id?: string;
  apply_mode?: unknown;
  enabled_providers?: unknown;
  hints_enabled?: unknown;
  reunion_enabled?: unknown;
  reunion_voice?: unknown;
  reunion_face?: unknown;
  colorize_enabled?: unknown;
}

/**
 * A row — or no row — as settings.
 *
 * An empty provider array is honoured as an empty array, unlike the email
 * settings' role list: "search nothing outside this tree" is a real
 * answer here, and one a family may well mean.
 *
 * An apply_mode this build cannot read falls back to 'review', not to the
 * stored value: an unrecognised permission level must never be treated as
 * the permissive one.
 *
 * The two reunion enums follow the same doctrine one step further. An
 * unreadable value there doesn't fall back to the column default, it
 * falls back to the FREE, LOCAL option — 'browser', 'portrait'. The
 * difference matters: a value this build can't read means a newer build
 * wrote a rung we don't know about, and guessing wrong in the direction
 * of "call the paid provider" is the guess that shows up on an invoice.
 */
export function aiSettingsFromRow(
  row: TreeAiSettingsRow | null | undefined
): TreeAiSettings {
  if (!row) return { ...TREE_AI_DEFAULTS, enabledProviders: [...DEFAULT_PROVIDERS] };
  return {
    applyMode: asApplyMode(row.apply_mode) ?? TREE_AI_DEFAULTS.applyMode,
    enabledProviders: Array.isArray(row.enabled_providers)
      ? normalizeProviders(row.enabled_providers)
      : [...DEFAULT_PROVIDERS],
    hintsEnabled: typeof row.hints_enabled === "boolean"
      ? row.hints_enabled
      : TREE_AI_DEFAULTS.hintsEnabled,
    reunionEnabled: typeof row.reunion_enabled === "boolean"
      ? row.reunion_enabled
      : TREE_AI_DEFAULTS.reunionEnabled,
    reunionVoice: asReunionVoice(row.reunion_voice) ?? TREE_AI_DEFAULTS.reunionVoice,
    reunionFace: asReunionFace(row.reunion_face) ?? TREE_AI_DEFAULTS.reunionFace,
    colorizeEnabled: typeof row.colorize_enabled === "boolean"
      ? row.colorize_enabled
      : TREE_AI_DEFAULTS.colorizeEnabled,
  };
}

/**
 * One tree's settings, read with whatever client the caller has. The
 * table's select policy is is_tree_member, so a caller's own client is
 * the right one everywhere in the app — no service role needed, and none
 * offered.
 *
 * A query error yields the defaults rather than throwing: the settings
 * being unreadable should not stop a member from reviewing a scan by
 * hand, and 'review' is the safe answer.
 */
export async function fetchTreeAiSettings(
  db: SupabaseClient,
  treeId: string
): Promise<TreeAiSettings> {
  const { data, error } = await db
    .from("tree_ai_settings")
    .select(
      "apply_mode, enabled_providers, hints_enabled, reunion_enabled, reunion_voice, reunion_face, colorize_enabled"
    )
    .eq("tree_id", treeId)
    .maybeSingle();
  if (error) return aiSettingsFromRow(null);
  return aiSettingsFromRow(data as TreeAiSettingsRow | null);
}
