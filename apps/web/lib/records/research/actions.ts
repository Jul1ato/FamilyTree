import { z } from "zod";
import { Assessment, SearchQuery, type Evidence, type ResearchState } from "./contracts";
import { parseRecordUri } from "../providers/openarch-client";

export const Action = z.object({
  action: z.enum([
    "search",
    "hydrate",
    "assess",
    "translate",
    "read",
    "finish",
  ]),
  explanation: z.string().max(1800),
  query: SearchQuery.nullable(),
  hitKey: z.string().max(400).nullable(),
  translation: z.string().max(12000).nullable(),
  language: z.enum(["nl", "en", "pl", "de", "fr"]).nullable(),
  evidenceId: z.string().uuid().nullable(),
  assessments: z.array(Assessment).max(20),
});
// A nested union is supported by strict model output. Each action requires
// its own inputs; irrelevant fields must be null/empty. An empty assessment
// or an invented evidence UUID can no longer masquerade as a valid action.
export function groundedDecision(state: ResearchState, evidence: Evidence[]) {
  const archiveCodes = [...new Set([
    "",
    ...state.searches.filter((s) => s.status === "complete").map((s) => s.query.archive),
    ...state.hits.filter((h) => h.provider === "openarch").map((h) => parseRecordUri(h.externalId)?.archiveCode ?? ""),
  ])];
  const unused = {
    explanation: z.string().max(1800),
    query: z.null(), hitKey: z.null(), translation: z.null(),
    language: z.null(), evidenceId: z.null(), assessments: z.array(Assessment).max(0),
  };
  const variants: z.ZodType[] = [
    z.object({ ...unused, action: z.literal("search"), query: SearchQuery.safeExtend({ archive: z.enum(archiveCodes).default("") }) }),
    z.object({ ...unused, action: z.literal("finish") }),
  ];
  const keys = state.hits.slice(-25).filter((h) => !evidence.some((e) => e.hit.key === h.key)).map((h) => h.key);
  if (keys.length) variants.push(z.object({ ...unused, action: z.literal("hydrate"), hitKey: z.enum(keys) }));
  for (const record of evidence.slice(-2)) {
    if (!record.plan) continue;
    const reference = { ...unused, evidenceId: z.literal(record.id) };
    const mentions = record.plan.persons.slice(0, 12);
    if (mentions.some((p) => p.candidates.length)) {
      // Mirror the evidence window in the prompt. IDs are choices from the
      // supplied source, never free-form strings the model must reproduce.
      const claimIds = record.claims.slice(0, 100).map((c) => c.id);
      const citations = claimIds.length ? z.array(z.enum(claimIds)).min(1).max(30) : z.array(z.string()).max(0);
      const comparisons = mentions.map((mention) => {
        const ids = mention.candidates.slice(0, 8).map((c) => c.personId);
        const candidate = ids.length ? z.enum(ids) : null;
        return Assessment.extend({
          mentionRef: z.literal(mention.ref),
          candidateId: candidate ? candidate.nullable() : z.null(),
          alternatives: candidate ? z.array(candidate).max(10) : z.array(z.string()).max(0),
          evidenceIds: citations,
          status: claimIds.length ? Assessment.shape.status : z.enum(["conflicting", "insufficient"]),
        });
      });
      const comparison = comparisons.length === 1 ? comparisons[0] : z.union([comparisons[0], comparisons[1], ...comparisons.slice(2)]);
      variants.push(z.object({ ...reference, action: z.literal("assess"), assessments: z.array(comparison).min(1).max(20) }));
    }
    if (record.plan.record.transcript) {
      variants.push(z.object({ ...reference, action: z.literal("translate"), translation: z.string().min(1).max(12000), language: z.enum(["nl", "en", "pl", "de", "fr"]) }));
      if (!record.plan.persons.length) variants.push(z.object({ ...reference, action: z.literal("read") }));
    }
  }
  const schema = z.object({ decision: z.union(variants as [z.ZodType, z.ZodType, ...z.ZodType[]]) });
  return { schema, jsonSchema: z.toJSONSchema(schema, { reused: "ref" }) };
}
