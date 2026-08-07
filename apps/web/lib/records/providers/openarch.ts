import "server-only";
import { a2aToExtractedRecord } from "./a2a";
import {
  fetchJson,
  PROVIDER_MAX_HITS,
  type ProviderHit,
  type ProviderQuery,
  type RecordProvider,
} from "./types";

// Open Archives (openarch.nl) — the primary provider.
//
// It aggregates the indexes of most Dutch regional and municipal
// archives: civil registration from 1811, church registers before it,
// population registers, notarial deeds. For a Dutch family this is the
// one that matters; the others are for the branches that left.
//
// Two things about using it responsibly, both of which are terms of use
// rather than nice-to-haves:
//
//   * The archive that holds the original is named in every hit and goes
//     into the citation. A record found here belongs to that archive; the
//     aggregator is how we found it, not who holds it.
//   * The permalink goes into sources.url, so anyone reading the family
//     archive in ten years can open the index entry themselves.
//
// ⚠ The response envelope below has not been exercised against a live
// call in this build — OPENARCH_API_KEY is unset, so `configured()` is
// false and the provider is never offered. The parsing is written to be
// tolerant and to say so in the log rather than to guess; the first real
// call is what confirms it.

const SEARCH_URL = "https://api.openarch.nl/1.1/records/search.json";

function apiKey(): string {
  return process.env.OPENARCH_API_KEY ?? "";
}

/** Turn a hit's own words into something a reviewer can read at a glance. */
function hitTitle(eventType: string, place: string, date: string): string {
  return [eventType, place, date].filter(Boolean).join(", ") || "Record";
}

function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

/**
 * The documents in a search response, wherever this version of the API
 * happens to put them.
 */
function documentsOf(body: unknown): unknown[] {
  if (Array.isArray(body)) return body;
  if (typeof body !== "object" || body === null) return [];
  const root = body as Record<string, unknown>;
  const response = root.response;
  if (typeof response === "object" && response !== null) {
    const docs = (response as Record<string, unknown>).docs;
    if (Array.isArray(docs)) return docs;
  }
  return asArray(root.docs ?? root.records ?? root.results);
}

function permalinkOf(doc: unknown, externalId: string): string {
  if (typeof doc === "object" && doc !== null) {
    const row = doc as Record<string, unknown>;
    for (const key of ["permalink", "url", "uri", "link"]) {
      const v = row[key];
      if (typeof v === "string" && v.startsWith("http")) return v;
    }
  }
  // openarchieven.nl serves an index entry at /{identifier}. Built only
  // from an id the response actually carried — never invented.
  return externalId ? `https://www.openarchieven.nl/${externalId}` : "";
}

function identifierOf(doc: unknown): string {
  if (typeof doc !== "object" || doc === null) return "";
  const row = doc as Record<string, unknown>;
  for (const key of ["identifier", "id", "pid", "a2a:Id"]) {
    const v = row[key];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return "";
}

export const openarchProvider: RecordProvider = {
  id: "openarch",

  configured() {
    return apiKey().length > 0;
  },

  async search(query: ProviderQuery): Promise<ProviderHit[]> {
    const key = apiKey();
    if (!key) return [];

    const params = new URLSearchParams({
      archive: "",
      // The index is surname-first; a query with neither name would ask
      // for a whole century of a village.
      name: [query.firstName, query.surname].filter(Boolean).join(" "),
      number_show: String(PROVIDER_MAX_HITS),
      start: "0",
      lang: "nl",
      api_key: key,
    });
    if (query.place) params.set("place", query.place);
    if (query.yearFrom !== null) params.set("start_date", String(query.yearFrom));
    if (query.yearTo !== null) params.set("end_date", String(query.yearTo));
    if (query.eventType !== "any") params.set("eventtype", query.eventType);

    const body = await fetchJson(`${SEARCH_URL}?${params.toString()}`);
    if (!body) return [];

    const hits: ProviderHit[] = [];
    for (const doc of documentsOf(body).slice(0, PROVIDER_MAX_HITS)) {
      const mapped = a2aToExtractedRecord(doc);
      if (!mapped) continue;
      const externalId = identifierOf(doc);
      const { record } = mapped;
      hits.push({
        provider: "openarch",
        externalId,
        title: hitTitle(record.recordType, record.placeText, record.recordDateRaw),
        eventType: record.recordType,
        dateRaw: record.recordDateRaw,
        place: record.placeText,
        url: permalinkOf(doc, externalId),
        // The names are what the model judges relevance on. It never
        // needs to read the dates — those are already mapped.
        snippet: record.persons
          .map((p) => `${p.name}${p.role ? ` (${p.role})` : ""}`)
          .join("; ")
          .slice(0, 400),
        record,
      });
    }
    return hits;
  },
};
