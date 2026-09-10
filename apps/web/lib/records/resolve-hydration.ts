import "server-only";
import logger from "@/lib/logger";
import { parseRecordUri, showRecord } from "./providers/openarch-client";
import { a2aToExtractedRecord } from "./providers/a2a";
import type { FetchFailure } from "./providers/types";
import { recallHydrated, type HydratedRecord } from "./hydrate-cache";

export type HydrationResult = { value: HydratedRecord; cached: boolean } | { error: "record_invalid" | "not_found" | "provider_unavailable" };
const pending = new Map<string, Promise<HydrationResult>>();
const transient = (failure: FetchFailure | undefined) => failure && (failure.kind === "network" || failure.code === "429" || Number(failure.code) >= 500);

async function hydrate(externalId: string): Promise<HydrationResult> {
  const ref = parseRecordUri(externalId);
  if (!ref) return { error: "record_invalid" };
  const cacheStart = performance.now();
  const cached = await recallHydrated(externalId);
  logger.info({ durationMs: Math.round(performance.now() - cacheStart), hit: !!cached }, "hints/resolve cache");
  if (cached) return { value: cached, cached: true };
  const deadline = Date.now() + 8_000;
  for (let attempt = 0; attempt < 2; attempt++) {
    let failure: FetchFailure | undefined;
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    const archiveStart = performance.now();
    const body = await showRecord(ref, Math.min(4_000, remaining), f => { failure = f; });
    logger.info({ durationMs: Math.round(performance.now() - archiveStart), attempt, failure }, "hints/resolve archive");
    if (body) {
      const mapped = a2aToExtractedRecord(body);
      return mapped ? { value: { record: mapped.record, archiveScan: mapped.archiveScan }, cached: false } : { error: "record_invalid" };
    }
    if (failure?.code === "404" || failure?.code === "410") return { error: "not_found" };
    if (!transient(failure)) return { error: "record_invalid" };
    if (attempt === 0 && deadline - Date.now() > 700) await new Promise(r => setTimeout(r, 700));
  }
  return { error: "provider_unavailable" };
}

export function resolveHydration(externalId: string): Promise<HydrationResult> {
  const key = externalId.toLowerCase();
  const existing = pending.get(key);
  if (existing) return existing;
  const request = hydrate(externalId).finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}
