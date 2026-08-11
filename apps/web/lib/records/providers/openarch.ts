import "server-only";
import { fold } from "@/lib/text/fold";
import { yearOf } from "../match";
import type { ArchiveScan, ExtractedRecord } from "../extraction";
import { a2aRecordType, a2aToExtractedRecord } from "./a2a";
import {
  externalIdOf,
  parseRecordUri,
  searchRecords,
  showRecord,
  type OpenarchSearchDoc,
} from "./openarch-client";
import {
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
// No API key — verified live against all three endpoints. Two things
// about using it responsibly, both terms of use rather than nice-to-haves:
//
//   * The archive that holds the original is named in every hit and goes
//     into the citation. A record found here belongs to that archive; the
//     aggregator is how we found it, not who holds it.
//   * The permalink goes into sources.url, so anyone reading the family
//     archive in ten years can open the index entry themselves.
//
// search.json answers with a flat summary row per hit, not A2A — verified
// live, and the reason this file is a two-step search-then-hydrate design
// rather than the one-step "parse every hit as A2A" it shipped as before.
// The full structured record only comes from show.json, one call at a
// time, for the hit a human actually chose to keep.

/** show.json is called from inside the enrich route's tool loop — kept
 *  short so one hydrate can't eat the run's time budget. */
const HYDRATE_TIMEOUT_MS = 6_000;
/** Raw rows fetched before filtering. Generous: filtering is client-side
 *  now (see below), so a name-only query needs room to find what fits. */
const RAW_FETCH_COUNT = 30;

function hitTitle(doc: OpenarchSearchDoc): string {
  return [doc.eventType, doc.place, doc.eventDateRaw].filter(Boolean).join(", ") || "Record";
}

/**
 * search.json ignores `eventtype`, `place`, `start_date` and `end_date` —
 * verified live, all four: identical `number_found` with or without them.
 * Filtering happens here instead, over fields the response actually
 * carries. `a2aRecordType` already knows the archives' Dutch vocabulary,
 * so reusing it here (search is called with lang=nl) is one fewer thing
 * to keep in sync with a2a.ts.
 */
function matchesQuery(doc: OpenarchSearchDoc, query: ProviderQuery): boolean {
  if (query.eventType !== "any" && a2aRecordType(doc.eventType) !== query.eventType) {
    return false;
  }
  if (query.place) {
    const needle = fold(query.place);
    if (!fold(doc.place).includes(needle)) return false;
  }
  const year = yearOf(doc.eventDateRaw);
  if (year !== null) {
    if (query.yearFrom !== null && year < query.yearFrom) return false;
    if (query.yearTo !== null && year > query.yearTo) return false;
  }
  return true;
}

export const openarchProvider: RecordProvider = {
  id: "openarch",

  configured() {
    return true;
  },

  async search(query: ProviderQuery): Promise<ProviderHit[]> {
    // The index is surname-first; a query with neither name would ask for
    // a whole century of a village.
    const name = [query.firstName, query.surname].filter(Boolean).join(" ").trim();
    if (!name) return [];

    const docs = await searchRecords({ name, numberShow: RAW_FETCH_COUNT });

    const hits: ProviderHit[] = [];
    const seen = new Set<string>();
    for (const doc of docs) {
      if (!matchesQuery(doc, query)) continue;
      const externalId = externalIdOf(doc.archiveCode, doc.identifier);
      if (seen.has(externalId)) continue;
      seen.add(externalId);

      hits.push({
        provider: "openarch",
        externalId,
        title: hitTitle(doc),
        eventType: doc.eventType,
        dateRaw: doc.eventDateRaw,
        place: doc.place,
        url: doc.url || `https://www.openarchieven.nl/${externalId}`,
        snippet: [doc.personName, doc.sourceType].filter(Boolean).join(" — "),
        // Not A2A — a search hit is a summary, never enough to review.
        // keep_record hydrates the one the model chose; see hydrate below.
        record: null,
      });
      if (hits.length >= PROVIDER_MAX_HITS) break;
    }
    return hits;
  },

  async hydrate(
    hit: ProviderHit
  ): Promise<{ record: ExtractedRecord; archiveScan: ArchiveScan | null } | null> {
    const ref = parseRecordUri(hit.externalId);
    if (!ref) return null;
    const body = await showRecord(ref, HYDRATE_TIMEOUT_MS);
    if (!body) return null;
    const mapped = a2aToExtractedRecord(body);
    if (!mapped) return null;
    return { record: mapped.record, archiveScan: mapped.archiveScan };
  },
};
