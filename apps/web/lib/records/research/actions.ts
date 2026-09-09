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
  language: z.enum(["nl", "en", "de", "fr"]).nullable(),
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
    if (record.plan.persons.some((p) => p.candidates.length)) {
      variants.push(z.object({ ...reference, action: z.literal("assess"), assessments: z.array(Assessment).min(1).max(20) }));
    }
    if (record.plan.record.transcript) {
      variants.push(z.object({ ...reference, action: z.literal("translate"), translation: z.string().min(1).max(12000), language: z.enum(["nl", "en", "de", "fr"]) }));
      if (!record.plan.persons.length) variants.push(z.object({ ...reference, action: z.literal("read") }));
    }
  }
  const schema = z.object({ decision: z.union(variants as [z.ZodType, z.ZodType, ...z.ZodType[]]) });
  return { schema, jsonSchema: z.toJSONSchema(schema, { reused: "ref" }) };
}
