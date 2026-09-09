import type { Evidence, Assessment, SearchHit } from "./contracts";
import type { ReviewPlan } from "../plan";
import type { ExtractedPerson } from "../extraction";
import type { TreePerson, TreeRelation } from "@/lib/tree/types";
import { fold } from "@/lib/text/fold";
import { phoneticKey } from "@/lib/search/phonetic";
import { boundedDistance } from "@/lib/search/distance";
import { yearOf } from "../match";

export function evidenceFrom(
  id: string,
  hit: SearchHit,
  plan: ReviewPlan | null,
): Evidence {
  const claims: Evidence["claims"] = [];
  if (plan) {
    for (const field of ["recordType", "recordDateRaw", "placeText", "archiveOrSource", "registrationNumber"] as const) {
      const original = plan.record[field];
      if (original) claims.push({ id: `${id}:record:${field}`, ref: "record", field, original, uncertainty: "source metadata" });
    }
    for (const p of plan.record.persons)
      for (const [field, original] of Object.entries(p)) {
        if (
          typeof original !== "string" ||
          !original ||
          ["ref", "confidence", "notes"].includes(field)
        )
          continue;
        claims.push({
          id: `${id}:${p.ref}:${field}`,
          ref: p.ref,
          field,
          original,
          uncertainty: p.confidence,
        });
      }
    plan.record.relationships.forEach((r, index) =>
      claims.push({
        id: `${id}:relation:${index}`,
        ref: r.person1Ref,
        field: "relationship",
        original: JSON.stringify(r),
        uncertainty: "source statement",
      }),
    );
  } else if (hit.snippet)
    claims.push({
      id: `${id}:excerpt`,
      ref: "page",
      field: "excerpt",
      original: hit.snippet,
      uncertainty: "Search fragment; incomplete document",
    });
  return { id, hit, plan, version: 1, claims };
}
/** Retrieval score only. Contradictory dates stay available for correction research. */
export function retrieveCandidates(
  mention: ExtractedPerson,
  persons: readonly TreePerson[],
  limit = 8,
) {
  const surname = fold(mention.surname || mention.name);
  const first = fold(mention.firstName);
  if (!surname && !first) return [];
  return persons
    .map((p) => {
      const family = fold(p.surname || p.name);
      let rank = 0;
      if (family && family === surname) rank += 5;
      else if (
        surname.length > 3 &&
        family.length > 3 &&
        (phoneticKey(surname) === phoneticKey(family) ||
          boundedDistance(surname, family, 2) <= 2)
      )
        rank += 2;
      if (fold(p.name) === fold(mention.name) && mention.name) rank += 8;
      if (first && fold(p.firstName) === first) rank += 2;
      if (rank < 4) return null;
      const a = yearOf(mention.birthDateRaw),
        b = yearOf(p.birth);
      if (a !== null && b !== null && Math.abs(a - b) <= 3) rank += 3;
      return { person: p, rank };
    })
    .filter((p): p is { person: TreePerson; rank: number } => p !== null)
    .sort((a, b) => b.rank - a.rank || a.person.id.localeCompare(b.person.id))
    .slice(0, limit);
}

export function validateAssessment(
  a: Assessment,
  evidence: Evidence,
  candidateIds: Set<string>,
): Assessment {
  const claims = new Set(evidence.claims.map((c) => c.id));
  if (!evidence.plan?.persons.some((p) => p.ref === a.mentionRef))
    throw new Error("unknown_mention");
  if (
    (a.candidateId && !candidateIds.has(a.candidateId)) ||
    a.alternatives.some((id) => !candidateIds.has(id))
  )
    throw new Error("unknown_candidate");
  if (a.evidenceIds.some((id) => !claims.has(id)))
    throw new Error("unknown_evidence");
  if (a.status === "possible" && !a.evidenceIds.length)
    throw new Error("missing_evidence");
  return a; // Traceability validation does not establish that the citation supports the claim.
}

export interface FamilyHypothesis {
  assignments: Record<string, string | null>;
  contradictions: string[];
}
/** Keep alternatives and none-of-these. A repeated mention may denote the same person;
 * only an actual self-relationship is structurally impossible. No score is a probability. */
export function familyHypotheses(
  evidence: Evidence,
  assessments: Assessment[],
  relations: TreeRelation[],
  width = 12,
): FamilyHypothesis[] {
  let beam: FamilyHypothesis[] = [{ assignments: {}, contradictions: [] }];
  for (const item of evidence.plan?.persons ?? []) {
    const a = assessments.find((x) => x.mentionRef === item.ref);
    const options = [
      ...new Set([a?.candidateId ?? null, ...(a?.alternatives ?? []), null]),
    ];
    beam = beam
      .flatMap((h) =>
        options.map((id) => ({
          assignments: { ...h.assignments, [item.ref]: id },
          contradictions: [...h.contradictions],
        })),
      )
      .map((h) => {
        for (const r of evidence.plan?.relations ?? []) {
          const one = h.assignments[r.person1Ref],
            two = h.assignments[r.person2Ref];
          if (one && two && one === two)
            h.contradictions.push(
              `self_relationship:${r.person1Ref}:${r.person2Ref}`,
            );
          if (
            one &&
            two &&
            r.kind === "parent_child" &&
            relations.some((t) => t[2] === 3 && t[0] === two && t[1] === one)
          )
            h.contradictions.push(
              `reversed_parent:${r.person1Ref}:${r.person2Ref}`,
            );
        }
        return { ...h, contradictions: [...new Set(h.contradictions)] };
      })
      .sort((a, b) => a.contradictions.length - b.contradictions.length)
      .slice(0, width);
  }
  return beam;
}
export function researchChecks(
  persons: TreePerson[],
  relations: TreeRelation[],
) {
  const findings: Array<{ personId: string; kind: string; detail: string }> =
    [];
  const names = new Map<string, TreePerson[]>();
  for (const p of persons) {
    const b = yearOf(p.birth),
      d = yearOf(p.death);
    if (b !== null && d !== null && b > d)
      findings.push({
        personId: p.id,
        kind: "chronology",
        detail: "Birth is later than death. Compare the original records.",
      });
    if (!p.birth || !p.birthPlace)
      findings.push({
        personId: p.id,
        kind: "missing_fact",
        detail: "A birth record could resolve a missing date or place.",
      });
    const key = fold(p.name);
    if (key) names.set(key, [...(names.get(key) ?? []), p]);
  }
  for (const group of names.values())
    if (group.length > 1)
      for (const p of group)
        findings.push({
          personId: p.id,
          kind: "namesakes",
          detail:
            "Several tree people share this name. Compare family and sources before merging.",
        });
  const ids = new Map(persons.map((p) => [p.id, p]));
  for (const r of relations.filter((r) => r[2] === 3)) {
    const b = yearOf(ids.get(r[0])?.birth),
      p = yearOf(ids.get(r[1])?.birth);
    if (b && p && b <= p)
      findings.push({
        personId: r[0],
        kind: "parent_chronology",
        detail:
          "Recorded parent is not older than child. Investigate dates and identity.",
      });
  }
  return findings.slice(0, 100);
}
