import "server-only";
import type { ProviderId } from "../ai-settings";
import { openarchProvider } from "./openarch";
import { wikitreeProvider } from "./wikitree";
import type { RecordProvider } from "./types";

// The registry, and the one place that decides which providers a given
// run may actually reach.
//
// Three gates, and they narrow — never widen:
//
//   1. the tree's setting     (owner/admin, stored in tree_ai_settings)
//   2. the reviewer's toggles (this run only, can only remove)
//   3. configured()           (a provider with no key doesn't exist)
//
// The intersection is what the enrich route hands the model as tools. A
// provider outside it is not disabled, not stubbed and not answered with
// "you may not" — it is simply absent from the tool list, so the model
// cannot offer the family a search it was never allowed to run.
//
// `websearch` is not in here. It is a pseudo-provider: it contributes
// Anthropic's server-side web_search tool to the runner rather than an
// HTTP call of our own, so the enrich route handles it directly.

const REGISTRY: Record<string, RecordProvider> = {
  [openarchProvider.id]: openarchProvider,
  [wikitreeProvider.id]: wikitreeProvider,
};

/** Providers that call an API of their own, in a stable order. */
export function resolveProviders(
  treeEnabled: readonly ProviderId[],
  requested: readonly ProviderId[] | null
): RecordProvider[] {
  const allowed = new Set(treeEnabled);
  const narrowed = requested
    ? new Set([...requested].filter((id) => allowed.has(id)))
    : allowed;
  return Object.values(REGISTRY).filter(
    (p) => narrowed.has(p.id) && p.configured()
  );
}

/** Is web search allowed on this run? Same three gates, no registry entry. */
export function webSearchEnabled(
  treeEnabled: readonly ProviderId[],
  requested: readonly ProviderId[] | null
): boolean {
  if (!treeEnabled.includes("websearch")) return false;
  return requested ? requested.includes("websearch") : true;
}

/** Which of the registry's providers have their key set, for the settings page. */
export function configuredProviderIds(): ProviderId[] {
  return Object.values(REGISTRY)
    .filter((p) => p.configured())
    .map((p) => p.id);
}

export type { RecordProvider } from "./types";
