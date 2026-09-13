import "server-only";
import { indexedHits } from "../branches/index-search";
import { fetchJson } from "../providers/types";
import {
  searchRecordsPage,
  OPENARCH_UA,
  externalIdOf,
} from "../providers/openarch-client";
import { resolveProviders } from "../providers";
import type { ProviderId } from "../ai-settings";
import type { SearchQuery, SearchPage, SearchHit } from "./contracts";

export function safeUrl(value: unknown): string {
  if (typeof value !== "string") return "";
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) ? url.href : "";
  } catch {
    return "";
  }
}
const str = (v: unknown) => (typeof v === "string" ? v : "");
async function searchLiveArchive(
  query: SearchQuery,
  enabled: ProviderId[],
): Promise<SearchPage> {
  const provider = query.provider ?? (query.mode === "trees" ? "wikitree" : "openarch");
  if (provider === "szukaj" || provider === "geneteka") throw new Error("source_coverage_unavailable");
  if ((provider === "wikitree") !== (query.mode === "trees")) throw new Error("invalid_provider_mode");
  if (!enabled.includes(provider)) throw new Error("provider_disabled");
  if (query.mode === "trees") {
    const adapter = resolveProviders(enabled, ["wikitree"])[0];
    if (!adapter) throw new Error("provider_unavailable");
    const hits = await adapter.search({
      surname: query.text,
      firstName: "",
      yearFrom: query.yearFrom,
      yearTo: query.yearTo,
      place: query.place,
      eventType: "any",
    });
    return {
      hits: hits.map((h) => ({
        ...h,
        key: `wikitree:${h.externalId}`,
        archive: "WikiTree",
        origin: "external_tree",
        locator: h.url,
      })),
      total: null,
      next: null,
      status: "partial",
      warnings: [
        "External trees are leads. This adapter returns a bounded result set and does not support pagination.",
      ],
      facets: {},
    };
  }
  if (query.mode === "fulltext") {
    const qs = new URLSearchParams({
      q: query.text,
      start: String(query.start),
      number_show: String(query.size),
      lang: "nl",
      format: "json",
    });
    for (const [k, v] of Object.entries({
      archive_code: query.archive,
      archive_number: query.archiveNumber,
      inventory_number: query.inventory,
      year_start: query.yearFrom,
      year_end: query.yearTo,
    })) {
      if (v !== null && v !== "") qs.set(k, String(v));
    }
    const body = await fetchJson(
      `https://api.openarchieven.nl/1.1/transcriptions/search.json?${qs}`,
      { headers: { "User-Agent": OPENARCH_UA } },
    );
    const response = (
      body as {
        response?: {
          docs?: Record<string, unknown>[];
          number_found?: number;
          facets?: Record<string, unknown[]>;
        };
      } | null
    )?.response;
    if (!response || !Array.isArray(response.docs))
      throw new Error("archive_unavailable");
    const hits: SearchHit[] = response.docs
      .filter((d) => typeof d.id === "string")
      .map((d) => {
        const archive = d.source_archive as { name?: string } | undefined;
        const inventory = d.inventory_number as
          | { title?: string; nr?: string }
          | undefined;
        return {
          key: `transcription:${d.id}`,
          provider: "openarch",
          externalId: str(d.id),
          title: inventory?.title || str(d.id),
          archive: archive?.name || "",
          eventType: "transcription",
          dateRaw: "",
          place: "",
          url: safeUrl(d.uri),
          snippet: Array.isArray(d.snippets)
            ? d.snippets
                .filter((s) => typeof s === "string")
                .join(" … ")
                .replace(/<[^>]*>/g, "")
            : "",
          record: null,
          origin: "transcription",
          locator: `${inventory?.nr || ""} / ${str(d.page)}`,
        };
      });
    const total =
      typeof response.number_found === "number" ? response.number_found : null;
    const count = response.docs.length;
    return {
      hits,
      total,
      next:
        count &&
        (total === null ? count >= query.size : query.start + count < total)
          ? query.start + count
          : null,
      status: "complete",
      warnings: [
        "Fragments are search excerpts, not a complete transcription. Year filters refer to the inventory period.",
      ],
      facets: response.facets ?? {},
    };
  }
  // The archive's documented name grammar accepts a period; separate place/role filters use their actual API names.
  const period =
    query.yearFrom !== null || query.yearTo !== null
      ? ` ${query.yearFrom ?? 1000}-${query.yearTo ?? 2200}`
      : "";
  const page = await searchRecordsPage({
    name: query.text + period,
    numberShow: query.size,
    start: query.start,
    archiveCode: query.archive,
    sourceType: query.sourceType,
    eventPlace: query.place,
    birthPlace: query.birthPlace,
    relationType: query.role,
    countryCode: query.country,
    sort: query.sort,
  });
  const hits: SearchHit[] = page.docs.map((d) => {
    const externalId = externalIdOf(d.archiveCode, d.identifier);
    return {
      key: `openarch:${externalId}`,
      provider: "openarch",
      externalId,
      title: [d.eventType, d.place, d.eventDateRaw].filter(Boolean).join(", "),
      eventType: d.eventType,
      dateRaw: d.eventDateRaw,
      place: d.place,
      url: safeUrl(d.url) || `https://www.openarchieven.nl/${externalId}`,
      snippet: [d.personName, d.sourceType].filter(Boolean).join(" — "),
      record: null,
      archive: d.archive,
      origin: "index",
      locator: externalId,
    };
  });
  return {
    hits: [...new Map(hits.map((h) => [h.key, h])).values()],
    total: page.total,
    next: page.next,
    status: "complete",
    warnings: [],
    facets: {},
  };
}

/** Local metadata supplements live retrieval; combined counts are never advertised as exhaustive. */
export async function searchArchive(
  query: SearchQuery,
  enabled: ProviderId[],
): Promise<SearchPage> {
  if (query.provider === "szukaj" || query.provider === "geneteka") throw new Error("source_coverage_unavailable");
  if (query.provider && ((query.provider === "wikitree") !== (query.mode === "trees"))) throw new Error("invalid_provider_mode");
  if (!enabled.includes(query.mode === "trees" ? "wikitree" : "openarch"))
    throw new Error("provider_disabled");
  const cached = await indexedHits(query);
  let live: SearchPage;
  try {
    live = await searchLiveArchive(query, enabled);
  } catch (error) {
    if (!cached.length) throw error;
    return {
      hits: cached,
      total: null,
      next: null,
      status: "partial",
      warnings: [
        "Live archive unavailable. Results cover only the selected local metadata collection.",
      ],
      facets: {},
    };
  }
  const fresh = cached.filter((h) => !live.hits.some((x) => x.key === h.key));
  if (!fresh.length) return live;
  return {
    ...live,
    hits: [...live.hits, ...fresh],
    total: null,
    status: "partial",
    warnings: [
      ...live.warnings,
      "Includes additional results from selected local metadata; live pagination remains available.",
    ],
  };
}
