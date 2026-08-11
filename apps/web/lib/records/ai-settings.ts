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

// ── The row ──────────────────────────────────────────────────────────

export interface TreeAiSettings {
  applyMode: ApplyMode;
  enabledProviders: ProviderId[];
  /** The nightly background scan (Vondsten) — separate from on-demand
   *  search, which enabledProviders alone already gates. Defaults on:
   *  the same name+birthyear-only, deceased-only privacy story the
   *  on-demand search already has, just running in the background. */
  hintsEnabled: boolean;
}

export const TREE_AI_DEFAULTS: TreeAiSettings = {
  applyMode: "review",
  enabledProviders: [...DEFAULT_PROVIDERS],
  hintsEnabled: true,
};

export interface TreeAiSettingsRow {
  tree_id?: string;
  apply_mode?: unknown;
  enabled_providers?: unknown;
  hints_enabled?: unknown;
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
    .select("apply_mode, enabled_providers, hints_enabled")
    .eq("tree_id", treeId)
    .maybeSingle();
  if (error) return aiSettingsFromRow(null);
  return aiSettingsFromRow(data as TreeAiSettingsRow | null);
}
