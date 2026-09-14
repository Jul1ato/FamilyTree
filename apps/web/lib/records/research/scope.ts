import { z } from "zod";
import type { TreePerson } from "@/lib/tree/types";
import type { SearchQuery } from "./contracts";
export const RunBudget = z.number().int().min(10).max(1000);
export const ScopeOverride = z
  .object({
    country: z
      .string()
      .regex(/^([A-Z]{2})?$/)
      .default(""),
    place: z.string().trim().max(100).default(""),
    yearFrom: z.number().int().min(1000).max(2200).nullable().default(null),
    yearTo: z.number().int().min(1000).max(2200).nullable().default(null),
  })
  .refine(
    (v) => v.yearFrom === null || v.yearTo === null || v.yearFrom <= v.yearTo,
    "Invalid year range",
  );
export type GeographicOverride = z.infer<typeof ScopeOverride>;
export type GeographicLead = {
  kind: string;
  text: string;
  country: string | null;
  source: string;
};
export type ResearchScope = {
  target: { id: string; name: string };
  objective: string;
  leads: GeographicLead[];
  countries: string[];
  override: GeographicOverride;
  automated: string[];
  availableProviders?: string[];
  manual: Array<{ name: string; url: string }>;
  yearFrom: number | null;
  yearTo: number | null;
};
export function countryFromPlace(text: string): string | null {
  // Only explicit countries and curated unambiguous place names; never surnames.
  if (
    /\b(poland|polska|polen|kołobrzeg|kolobrzeg|warszawa|kraków)\b/iu.test(text)
  )
    return "PL";
  if (/\b(netherlands|nederland|amsterdam|rotterdam|utrecht)\b/iu.test(text))
    return "NL";
  if (/\b(belgium|belgië|belgie|belgique|antwerpen|brussel)\b/iu.test(text))
    return "BE";
  return null;
}
export function buildResearchScope(
  person: TreePerson,
  objective: string,
  enabled: string[],
  override = ScopeOverride.parse({}),
  events: Array<{ kind: string; text: string }> = [],
): ResearchScope {
  const leads: GeographicLead[] = [];
  for (const [kind, text] of [
    ["birth", person.birthPlace],
    ["death", person.deathPlace],
  ] as const)
    if (text)
      leads.push({
        kind,
        text,
        country: countryFromPlace(text),
        source: `person.${kind}Place`,
      });
  for (const event of events)
    if (event.text)
      leads.push({
        ...event,
        text: event.text.slice(0, 1000),
        country: countryFromPlace(event.text),
        source: "life_event",
      });
  // Notes are leads, not independently established facts. Keep the supporting excerpt.
  for (const text of (person.notes ?? "")
    .split(/\n|(?<=[.!?])\s+/)
    .slice(0, 40)) {
    const country = countryFromPlace(text);
    if (country)
      leads.push({
        kind: /cmentarz|cemetery|burial|grafsteen|begraven/iu.test(text)
          ? "burial_lead"
          : "note_lead",
        text: text.slice(0, 1000),
        country,
        source: "person.notes",
      });
  }
  if (override.country || override.place)
    leads.push({
      kind: "user_override",
      text: override.place || override.country,
      country: override.country || countryFromPlace(override.place),
      source: "run_settings",
    });
  const overrideCountry = override.country || countryFromPlace(override.place);
  const countries = overrideCountry
    ? [overrideCountry]
    : [...new Set(leads.map((l) => l.country).filter((c): c is string => !!c))];
  const automated =
    countries.some((c) => c === "NL" || c === "BE") &&
    enabled.includes("openarch")
      ? ["openarch"]
      : [];
  if (countries.length && enabled.includes("wikitree"))
    automated.push("wikitree");
  return {
    target: { id: person.id, name: person.name },
    objective,
    leads: leads.slice(0, 30),
    countries,
    override,
    automated,
    availableProviders: enabled,
    manual: countries.includes("PL")
      ? [
          {
            name: "Szukaj w Archiwach",
            url: "https://www.szukajwarchiwach.gov.pl/",
          },
          { name: "Geneteka", url: "https://geneteka.genealodzy.pl/" },
        ]
      : [],
    yearFrom:
      override.yearFrom ??
      (person.birth ? Number(person.birth.slice(0, 4)) || null : null),
    yearTo:
      override.yearTo ??
      (person.death ? Number(person.death.slice(0, 4)) || null : null),
  };
}
export function assertResearchCoverage(
  query: SearchQuery,
  scope: ResearchScope,
) {
  const provider =
    query.provider ?? (query.mode === "trees" ? "wikitree" : "openarch");
  if (!scope.countries.length) throw new Error("geography_required");
  if (!scope.automated.includes(provider))
    throw new Error("source_coverage_unavailable");
  if (query.country && !scope.countries.includes(query.country.toUpperCase()))
    throw new Error("source_coverage_unavailable");
  if (
    provider === "openarch" &&
    query.country &&
    !["NL", "BE"].includes(query.country.toUpperCase())
  )
    throw new Error("source_coverage_unavailable");
}
export function languageInstruction(locale: string) {
  return `Write all explanations, progress and conclusions in ${locale === "pl" ? "Polish" : locale === "nl" ? "Dutch" : "English"}, regardless of the language of notes or archive material. Preserve original names and source quotations; keep translations separate.`;
}
