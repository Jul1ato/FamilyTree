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
import { acquireArchiveSlot } from "./rate-limit";

export interface ProviderQuery {
  surname: string;
  firstName: string;
  /** Inclusive window on the event year. Null means unbounded. */
  yearFrom: number | null;
  yearTo: number | null;
  place: string;
  eventType: "birth" | "marriage" | "death" | "any";
  start?: number;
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
 * Why a `fetchJson` call returned null. Callers that only need "did it
 * work" ignore this entirely — it exists for the one caller (the
 * record-hints cron) that needs to tell "openarch is down" apart from
 * "openarch rejected us" apart from "this network can't reach openarch at
 * all", because those three point at completely different fixes.
 */
export interface FetchFailure {
  /** "http" for a non-2xx response, "network" for anything fetch() itself
   *  threw (DNS, connect, timeout, TLS). */
  kind: "http" | "network" | "parse";
  /** HTTP status for kind "http"; the Node/undici error code (e.g.
   *  "UND_ERR_CONNECT_TIMEOUT", "ENOTFOUND") for kind "network", or
   *  "unknown" when the thrown value carried no identifiable code. */
  code: string;
  message: string;
}

/**
 * fetch with a deadline, returning null rather than throwing.
 *
 * A provider being slow or down is an ordinary Tuesday, not an error the
 * user needs to see: the run continues with whatever the other providers
 * found, and the route logs the failure. `onFailure`, when given, also
 * gets a structured reason — every other caller can leave it out and
 * nothing changes for them.
 */
export async function fetchJson(
  url: string,
  init?: RequestInit,
  timeoutMs: number = PROVIDER_TIMEOUT_MS,
  onFailure?: (failure: FetchFailure) => void
): Promise<unknown | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    if (["api.openarch.nl", "api.openarchieven.nl"].includes(new URL(url).hostname)) {
      let abort: () => void = () => {};
      try {
        await Promise.race([
          acquireArchiveSlot(controller.signal),
          new Promise<never>((_, reject) => {
            abort = () => reject(new DOMException("Archive deadline exceeded", "AbortError"));
            controller.signal.addEventListener("abort", abort, { once: true });
          }),
        ]);
      } finally { controller.signal.removeEventListener("abort", abort); }
    }
    controller.signal.throwIfAborted();
    const res = await fetch(url, {
      ...init,
      signal: controller.signal,
      // These are public indexes; nothing personal goes in a header, and
      // nothing about the family is cached at the edge.
      cache: "no-store",
    });
    if (!res.ok) {
      logger.warn({ url, status: res.status }, "fetchJson: non-ok response");
      onFailure?.({ kind: "http", code: String(res.status), message: res.statusText });
      return null;
    }
    return (await res.json()) as unknown;
  } catch (err) {
    const cause = err instanceof Error ? err.cause : undefined;
    const causeCode =
      cause instanceof Error ? (cause as { code?: string }).code : undefined;
    logger.warn(
      {
        url,
        err: err instanceof Error ? err.message : String(err),
        cause:
          cause instanceof Error
            ? { name: cause.name, message: cause.message, code: causeCode }
            : cause,
      },
      "fetchJson: request failed"
    );
    onFailure?.({
      kind: err instanceof SyntaxError ? "parse" : "network",
      // Prefer the cause's code (e.g. undici's "UND_ERR_CONNECT_TIMEOUT")
      // over the wrapping AbortError's own name, which is always just
      // "AbortError" and would make every distinct failure look the same.
      code: causeCode ?? (err instanceof Error ? err.name : "unknown"),
      message: err instanceof Error ? err.message : String(err),
    });
    return null;
  } finally {
    clearTimeout(timer);
  }
}
