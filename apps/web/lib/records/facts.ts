import type { HintListItem } from "./hint-display";
import type { ReviewPlan } from "./plan";

export const factFields = ["birthPlace", "birthDateRaw", "deathPlace", "deathDateRaw"] as const;
export type FactField = typeof factFields[number];
export type ExtractedFacts = Partial<Record<FactField, string>>;
export type FactAssessment = { field: FactField; value: string; status: "recorded" | "new" | "conflict" };
export const normalizeFact = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();

function normalizedField(field: FactField, value: string) {
  const text = normalizeFact(value);
  return field.endsWith("DateRaw") ? text.replace(/^(\d{2})-(\d{2})-(\d{4})$/, "$3-$2-$1") : text;
}

export function assessFacts(facts: ExtractedFacts, current: Partial<Record<FactField, string | null>>): FactAssessment[] {
  return factFields.flatMap(field => {
    const value = facts[field];
    if (!value?.trim()) return [];
    const existing = current[field];
    const a = normalizedField(field, existing ?? ""), b = normalizedField(field, value);
    const dates = field.endsWith("DateRaw") && /^\d{4}(-\d{2}){0,2}$/.test(a) && /^\d{4}(-\d{2}){0,2}$/.test(b);
    return [{ field, value, status: !a ? "new" : a === b || (dates && a.startsWith(b + "-")) ? "recorded" : dates && b.startsWith(a + "-") ? "new" : "conflict" }];
  });
}

// Only an unambiguous match can turn a source's place into THIS person's fact.
export function factsForPerson(plan: ReviewPlan, personId: string): ExtractedFacts | null {
  const matches = plan.persons.filter(p => p.unambiguous && p.suggestion.kind === "match" && p.suggestion.personId === personId);
  if (matches.length !== 1) return null;
  return Object.fromEntries(factFields.flatMap(field => {
    const value = matches[0].fieldUpdates[field];
    return typeof value === "string" && value.trim() ? [[field, value]] : [];
  }));
}

export interface SourceGroup { key: string; rows: HintListItem[]; sourceCount: number; facts: FactAssessment[]; }
export function groupSupportingSources(hints: HintListItem[]): SourceGroup[] {
  const groups = new Map<string, SourceGroup>();
  for (const hint of hints) {
    const facts = hint.facts ?? [];
    // A full signature deliberately keeps different dates and extra assertions apart.
    const signature = facts.length ? ["facts", ...facts.map(f => [f.field, normalizedField(f.field, f.value)]).sort()]
      : hint.summary.eventtype && hint.summary.eventplace && hint.score >= 60
        ? ["event", normalizeFact(hint.summary.eventtype), normalizeFact(hint.summary.eventplace), hint.summary.birth_year]
        : ["unknown", hint.id];
    const key = JSON.stringify([hint.personId, signature]);
    const group = groups.get(key) ?? { key, rows: [], sourceCount: 0, facts };
    group.rows.push(hint);
    group.sourceCount = new Set(group.rows.map(row => row.externalId)).size;
    groups.set(key, group);
  }
  return [...groups.values()];
}
