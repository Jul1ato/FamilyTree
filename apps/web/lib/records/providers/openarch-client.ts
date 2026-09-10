import "server-only";
import { fetchJson, type FetchFailure } from "./types";

// The raw HTTP surface of openarch.nl, shared by the interactive provider
// (openarch.ts), the nightly hint scan and the hint-resolve route. Nothing
// in here knows about the tree, the matcher or the review panel — it turns
// three endpoints into plain data and nothing more.
//
// No API key. Verified live against all three endpoints while building
// this: the aggregator's public API has never required one, and the
// `OPENARCH_API_KEY` this app used to gate on doesn't exist in their docs
// or their error responses. What they do ask for is a descriptive User
// Agent, which is the one header every call here sends.
//
// Rate limit is 4 requests/second per IP; callers that make more than a
// handful of requests in a run (the nightly scan) are responsible for
// their own pacing — this file makes one call per invocation and waits
// for nothing.

export const OPENARCH_UA =
  "Stamboom (https://app.stamboom.xyz; julianthegroot@gmail.com)";

const SEARCH_URL = "https://api.openarch.nl/1.1/records/search.json";
const MATCH_URL = "https://api.openarch.nl/1.0/records/match.json";
const SHOW_URL = "https://api.openarch.nl/1.1/records/show.json";

function ua(): RequestInit {
  return { headers: { "User-Agent": OPENARCH_UA } };
}

// ── Dates ────────────────────────────────────────────────────────────

/**
 * search.json and match.json render a date as {year, month, day} — same
 * information as A2A's {Year, Month, Day}, different casing, no shared
 * parser worth building for two call sites that read different keys.
 */
function eventDateFromParts(d: unknown): string {
  if (typeof d !== "object" || d === null) return "";
  const row = d as Record<string, unknown>;
  const year = typeof row.year === "number" ? row.year : null;
  if (!year) return "";
  const month = typeof row.month === "number" ? row.month : null;
  const day = typeof row.day === "number" ? row.day : null;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (day && month) return `${pad(day)}-${pad(month)}-${year}`;
  if (month) return `${pad(month)}-${year}`;
  return String(year);
}

// ── Record identity ──────────────────────────────────────────────────

export interface RecordUri {
  archiveCode: string;
  identifier: string;
}

/**
 * The archive code and identifier out of any URI openarchieven.nl hands
 * back — the index permalink (…/frl:GUID), the same with a trailing
 * language segment (…/frl:GUID/en), or match.json's bare `uri` field.
 *
 * @returns null when the string has no `code:identifier` pair in it — a
 *   caller should treat that as "cannot look this hit up", not guess.
 */
export function parseRecordUri(uri: string): RecordUri | null {
  const m = /([a-zA-Z0-9]+):([0-9a-fA-F-]{8,})/.exec(uri);
  if (!m) return null;
  return { archiveCode: m[1].toLowerCase(), identifier: m[2] };
}

/** The stable key this app cites a record by: "frl:0cd78bdf-…", lowercase. */
export function externalIdOf(archiveCode: string, identifier: string): string {
  return `${archiveCode.toLowerCase()}:${identifier.toLowerCase()}`;
}

// ── search.json — flat summary rows, NOT A2A ───────────────────────────
//
// Verified live: the search endpoint answers with one flat row per hit
// (personname, eventtype, eventplace…), not the nested Person/Event/
// Source structure A2A uses. The full structured record for a hit this
// app wants to show only comes from show.json, one call at a time — see
// hydrateOpenarchHit in openarch.ts.

export interface OpenarchSearchDoc {
  archiveCode: string;
  identifier: string;
  archive: string;
  personName: string;
  eventType: string;
  eventDateRaw: string;
  place: string;
  sourceType: string;
  url: string;
}

export function parseSearchDocs(body: unknown): OpenarchSearchDoc[] {
  const docs = docsOf(body);
  const out: OpenarchSearchDoc[] = [];
  for (const raw of docs) {
    if (typeof raw !== "object" || raw === null) continue;
    const row = raw as Record<string, unknown>;
    const archiveCode = str(row.archive_code);
    const identifier = str(row.identifier);
    if (!archiveCode || !identifier) continue;
    out.push({
      archiveCode,
      identifier,
      archive: str(row.archive) || str(row.archive_org),
      personName: str(row.personname),
      eventType: str(row.eventtype),
      eventDateRaw: eventDateFromParts(row.eventdate),
      place: Array.isArray(row.eventplace)
        ? row.eventplace.filter((p): p is string => typeof p === "string").join(", ")
        : str(row.eventplace),
      sourceType: str(row.sourcetype),
      url: str(row.url),
    });
  }
  return out;
}

export interface RecordSearchParams {
  name: string; numberShow: number; start?: number; archiveCode?: string;
  sourceType?: string; eventPlace?: string; birthPlace?: string;
  relationType?: string; countryCode?: string; sort?: number;
}

export async function searchRecordsPage(params: RecordSearchParams): Promise<{
  docs: OpenarchSearchDoc[]; total: number | null; next: number | null;
}> {
  const size = Math.max(1, Math.min(100, Math.floor(params.numberShow)));
  const start = Math.max(0, Math.floor(params.start ?? 0));
  const qs = new URLSearchParams({ name: params.name, number_show: String(size), start: String(start), lang: "nl" });
  for (const [key, value] of Object.entries({ archive_code: params.archiveCode, sourcetype: params.sourceType,
    eventplace: params.eventPlace, birthplace: params.birthPlace, relationtype: params.relationType,
    country_code: params.countryCode, sort: params.sort })) {
    if (value !== undefined && value !== "") qs.set(key, String(value));
  }
  const body = await fetchJson(`${SEARCH_URL}?${qs}`, ua());
  if (!body || typeof body !== "object" || !("response" in body)) throw new Error("archive_unavailable");
  const response = (body as { response: { number_found?: unknown; docs?: unknown } }).response;
  if (!response || !Array.isArray(response.docs)) throw new Error("archive_invalid_response");
  const docs = parseSearchDocs(body);
  const total = typeof response.number_found === "number" ? response.number_found : null;
  const consumed = response.docs.length;
  return { docs, total, next: consumed && (total === null ? consumed >= size : start + consumed < total) ? start + consumed : null };
}

export async function searchRecords(params: RecordSearchParams): Promise<OpenarchSearchDoc[]> {
  return (await searchRecordsPage(params)).docs;
}

// ── match.json — every record mentioning a name+birthyear ─────────────
//
// Keyless, deterministic, zero AI tokens: this is the primitive the
// nightly hint scan runs on. Verified live: the response carries no event
// year at all, only eventplace — a common name floods this with
// unrelated people of the same name, which is what lib/records/hints.ts's
// floodGuard exists to contain.

export interface OpenarchMatchDoc {
  archiveCode: string;
  identifier: string;
  archive: string;
  eventType: string;
  place: string;
  sourceType: string;
  url: string;
}

export function parseMatchDocs(body: unknown): OpenarchMatchDoc[] {
  const docs = docsOf(body);
  const out: OpenarchMatchDoc[] = [];
  for (const raw of docs) {
    if (typeof raw !== "object" || raw === null) continue;
    const row = raw as Record<string, unknown>;
    const uri = str(row.uri);
    const parsed = uri ? parseRecordUri(uri) : null;
    const archiveCode = str(row.archive_code) || parsed?.archiveCode || "";
    const identifier = parsed?.identifier || "";
    if (!archiveCode || !identifier) continue;
    out.push({
      archiveCode,
      identifier,
      archive: str(row.archive),
      eventType: str(row.eventtype),
      place: Array.isArray(row.eventplace)
        ? row.eventplace.filter((p): p is string => typeof p === "string").join(", ")
        : str(row.eventplace),
      sourceType: str(row.sourcetype),
      url: uri,
    });
  }
  return out;
}

/**
 * @returns null when the call itself failed (network, timeout, non-2xx)
 *   — distinct from an empty array, which means the call succeeded and
 *   nobody matched. The nightly scan's circuit breaker (api/cron/
 *   record-hints) counts the former and must never count the latter.
 *
 * `onFailure`, when given, receives why — see FetchFailure. Optional so
 * the interactive search route (which just needs "did it work") is
 * unaffected; the nightly scan is the one caller that reads it, to log a
 * real error code instead of the guesswork that hid an aborting cron for
 * two weeks straight.
 */
export async function matchRecords(
  params: { name: string; birthyear: number },
  onFailure?: (failure: FetchFailure) => void
): Promise<OpenarchMatchDoc[] | null> {
  const qs = new URLSearchParams({
    name: params.name,
    birthyear: String(params.birthyear),
    lang: "nl",
  });
  const body = await fetchJson(
    `${MATCH_URL}?${qs.toString()}`,
    ua(),
    undefined,
    onFailure
  );
  return body ? parseMatchDocs(body) : null;
}

// ── show.json — the full A2A document for one record ───────────────────
//
// Returns the raw body unparsed: a2aToExtractedRecord (a2a.ts) is the
// mapper, and keeping the two apart is what lets the mapper be tested
// against a fixture without a network call.

export async function showRecord(
  ref: RecordUri,
  timeoutMs?: number,
  onFailure?: (failure: FetchFailure) => void
): Promise<unknown | null> {
  const qs = new URLSearchParams({
    archive: ref.archiveCode,
    identifier: ref.identifier,
    lang: "nl",
  });
  return fetchJson(`${SHOW_URL}?${qs.toString()}`, ua(), timeoutMs, onFailure);
}

// ── Shared plumbing ──────────────────────────────────────────────────

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function docsOf(body: unknown): unknown[] {
  if (typeof body !== "object" || body === null) return [];
  const response = (body as Record<string, unknown>).response;
  if (typeof response !== "object" || response === null) return [];
  const docs = (response as Record<string, unknown>).docs;
  return Array.isArray(docs) ? docs : [];
}
