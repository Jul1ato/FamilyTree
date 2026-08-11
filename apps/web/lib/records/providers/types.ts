// What an external record service looks like from inside this app.
//
// Deliberately small. A provider takes a normalised query and answers a
// list of hits; it does not know about the tree, the matcher, the model
// or the review panel. Adding FamilySearch later means one more file that
// implements this and one more line in the registry.
//
// The `record` field is the important one. When a provider returns
// STRUCTURED data — Open Archives answers in A2A, the Dutch archival
// interchange format — we map it to an ExtractedRecord in plain code and
// hand the model a finished record it never has to re-type. That removes
// the largest hallucination surface in the whole feature: a model cannot
// misquote a date it was never asked to copy. Providers that only give
// prose (a web-search snippet) leave `record` null, and only those go
// through the model's report_record tool.

import type { ProviderId } from "../ai-settings";
import type { ArchiveScan, ExtractedRecord } from "../extraction";
import logger from "@/lib/logger";

export interface ProviderQuery {
  surname: string;
  firstName: string;
  /** Inclusive window on the event year. Null means unbounded. */
  yearFrom: number | null;
  yearTo: number | null;
  place: string;
  eventType: "birth" | "marriage" | "death" | "any";
}

export interface ProviderHit {
  provider: ProviderId;
  /** Stable id at the provider, for the citation. */
  externalId: string;
  title: string;
  /** The provider's own word for what kind of record this is. */
  eventType: string;
  dateRaw: string;
  place: string;
  /** Permalink a human can open. Goes into sources.url. */
  url: string;
  /** One or two lines, for the model to judge relevance by. */
  snippet: string;
  /**
   * Mapped in code from the provider's structured answer, or null when
   * the provider only offered prose.
   */
  record: ExtractedRecord | null;
}

export interface RecordProvider {
  id: ProviderId;
  /** False when the key is unset. An unconfigured provider is never offered. */
  configured(): boolean;
  search(query: ProviderQuery): Promise<ProviderHit[]>;
  /**
   * For a provider whose search hits arrive with `record: null` — the
   * summary was enough to list, but not enough to review. Called once,
   * only for the hit the caller actually chose, so a search that returns
   * ten hits costs one extra request rather than ten.
   */
  hydrate?(
    hit: ProviderHit
  ): Promise<{ record: ExtractedRecord; archiveScan: ArchiveScan | null } | null>;
}

/** Every provider call is bounded — a hung index must not hold a route open. */
export const PROVIDER_TIMEOUT_MS = 12_000;
/** Per search. More than this is a list nobody reads and tokens nobody needs. */
export const PROVIDER_MAX_HITS = 10;

/**
 * fetch with a deadline, returning null rather than throwing.
 *
 * A provider being slow or down is an ordinary Tuesday, not an error the
 * user needs to see: the run continues with whatever the other providers
 * found, and the route logs the failure.
 */
export async function fetchJson(
  url: string,
  init?: RequestInit,
  timeoutMs: number = PROVIDER_TIMEOUT_MS
): Promise<unknown | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...init,
      signal: controller.signal,
      // These are public indexes; nothing personal goes in a header, and
      // nothing about the family is cached at the edge.
      cache: "no-store",
    });
    if (!res.ok) {
      logger.warn({ url, status: res.status }, "fetchJson: non-ok response");
      return null;
    }
    return (await res.json()) as unknown;
  } catch (err) {
    const cause = err instanceof Error ? err.cause : undefined;
    logger.warn(
      {
        url,
        err: err instanceof Error ? err.message : String(err),
        cause:
          cause instanceof Error
            ? { name: cause.name, message: cause.message, code: (cause as { code?: string }).code }
            : cause,
      },
      "fetchJson: request failed"
    );
    return null;
  } finally {
    clearTimeout(timer);
  }
}
