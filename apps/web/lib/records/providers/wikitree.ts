import "server-only";
import { normalizeExtractedRecord } from "../extraction";
import {
  fetchJson,
  PROVIDER_MAX_HITS,
  type ProviderHit,
  type ProviderQuery,
  type RecordProvider,
} from "./types";

// WikiTree — the collaborative single-family-tree project.
//
// Different in kind from Open Archives, and the difference decides how it
// is used here. Open Archives indexes DOCUMENTS: a birth certificate is
// evidence, and what it says is what the clerk wrote. WikiTree holds
// PROFILES: somebody else's conclusion about a person, sourced well or
// badly, and occasionally merged from a fourth cousin's guess.
//
// So a WikiTree hit becomes a one-person record with `confidence: "low"`
// and no relationships at all. It is a lead — "there is a profile for
// somebody with this name and these years, go and read it" — and the link
// in the citation is the point. Importing a stranger's family structure
// on the strength of a name match is exactly the duplication this feature
// is otherwise built to avoid.
//
// No API key: the search endpoint is public. WikiTree's terms require
// attribution and forbid bulk harvesting; ten profiles per search, on a
// human's button press, is neither.
//
// ⚠ Like the Open Archives envelope, the response shape below is written
// defensively and has not been exercised against a live call in this
// build. It fails to "no results", never to a half-invented person.

const SEARCH_URL = "https://plus.wikitree.com/function/WTWebProfileSearch/Profiles.json";

function asRows(body: unknown): unknown[] {
  if (Array.isArray(body)) return body;
  if (typeof body !== "object" || body === null) return [];
  const root = body as Record<string, unknown>;
  const response = root.response;
  if (typeof response === "object" && response !== null) {
    const profiles = (response as Record<string, unknown>).profiles;
    if (Array.isArray(profiles)) return profiles;
  }
  const profiles = root.profiles ?? root.matches ?? root.results;
  return Array.isArray(profiles) ? profiles : [];
}

function str(row: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const v = row[key];
    if (typeof v === "string" && v.trim()) return v.trim();
    if (typeof v === "number" && Number.isFinite(v)) return String(v);
  }
  return "";
}

/** WikiTree dates are "1897-03-12", with 00 for an unknown part. */
function wikitreeDate(raw: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
  if (!m) return /^\d{4}$/.test(raw.trim()) ? raw.trim() : "";
  const [, year, month, day] = m;
  if (year === "0000") return "";
  if (month === "00") return year;
  if (day === "00") return `${month}-${year}`;
  return `${day}-${month}-${year}`;
}

export const wikitreeProvider: RecordProvider = {
  id: "wikitree",

  configured() {
    return true;
  },

  async search(query: ProviderQuery): Promise<ProviderHit[]> {
    const name = [query.firstName, query.surname].filter(Boolean).join(" ").trim();
    if (!name) return [];

    const params = new URLSearchParams({
      Query: [
        name,
        query.yearFrom !== null && query.yearTo !== null
          ? `BirthDate>${query.yearFrom} BirthDate<${query.yearTo}`
          : "",
      ]
        .filter(Boolean)
        .join(" "),
      MaxProfiles: String(PROVIDER_MAX_HITS),
      Format: "JSON",
    });

    const body = await fetchJson(`${SEARCH_URL}?${params.toString()}`);
    if (!body) throw new Error("wikitree_unavailable");

    const hits: ProviderHit[] = [];
    for (const raw of asRows(body).slice(0, PROVIDER_MAX_HITS)) {
      if (typeof raw !== "object" || raw === null) continue;
      const row = raw as Record<string, unknown>;

      const wikiId = str(row, "Name", "WikiTreeID", "PageName");
      const firstName = str(row, "FirstName", "RealName", "BirthName");
      const surname = str(row, "LastNameAtBirth", "LastNameCurrent", "LastName");
      const fullName =
        str(row, "LongName", "LongNamePrivate") ||
        [firstName, surname].filter(Boolean).join(" ");
      if (!fullName) continue;

      const birthDateRaw = wikitreeDate(str(row, "BirthDate", "BirthDateDecade"));
      const deathDateRaw = wikitreeDate(str(row, "DeathDate", "DeathDateDecade"));
      const gender = str(row, "Gender");

      const record = normalizeExtractedRecord({
        recordType: "other",
        recordDateRaw: "",
        placeText: str(row, "BirthLocation"),
        archiveOrSource: "WikiTree",
        registrationNumber: wikiId,
        transcript: "",
        confidenceNote:
          "WikiTree profile — somebody else's research, not a document. Check their sources before trusting a detail.",
        persons: [
          {
            ref: "p1",
            role: "subject",
            name: fullName,
            firstName,
            surname,
            gender: gender === "Male" ? "M" : gender === "Female" ? "V" : "X",
            birthDateRaw,
            birthPlace: str(row, "BirthLocation"),
            deathDateRaw,
            deathPlace: str(row, "DeathLocation"),
            ageAtRecord: "",
            occupation: "",
            residence: "",
            // A conclusion, not evidence — and `low` is what keeps it out
            // of the unambiguous subset that `auto` mode may apply.
            confidence: "low",
            notes: "",
          },
        ],
        relationships: [],
      });

      hits.push({
        provider: "wikitree",
        externalId: wikiId,
        title: fullName,
        eventType: "profile",
        dateRaw: birthDateRaw,
        place: str(row, "BirthLocation"),
        url: wikiId ? `https://www.wikitree.com/wiki/${encodeURIComponent(wikiId)}` : "",
        snippet: [fullName, birthDateRaw, deathDateRaw].filter(Boolean).join(" — "),
        record,
      });
    }
    return hits;
  },
};
