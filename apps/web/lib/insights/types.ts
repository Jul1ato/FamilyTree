import { z } from "zod";
export const topics = [
  "overview",
  "relationships",
  "places",
  "ages",
  "births",
  "marriages",
  "children",
  "endings",
] as const;
export type Topic = (typeof topics)[number];
export const scopeSchema = z
  .object({
    direction: z.enum(["all", "ancestors", "descendants"]).default("all"),
    personId: z.string().uuid().optional(),
    generation: z.number().int().min(0).max(100).optional(),
    from: z.number().int().min(1).max(9999).optional(),
    to: z.number().int().min(1).max(9999).optional(),
  })
  .strict()
  .refine((s) => s.direction === "all" || !!s.personId, "Choose a person")
  .refine(
    (s) => s.generation === undefined || s.direction !== "all",
    "Generation requires a branch",
  )
  .refine(
    (s) => s.from === undefined || s.to === undefined || s.from <= s.to,
    "Invalid year range",
  );
export const querySchema = z
  .object({
    topic: z.enum(topics).default("overview"),
    scope: scopeSchema.default({ direction: "all" }),
    compare: scopeSchema.optional(),
  })
  .strict();
export type Scope = z.infer<typeof scopeSchema>;
export type InsightsQuery = z.infer<typeof querySchema>;
export interface DivorceEvent {
  id: string;
  personId: string | null;
  relationKey: string | null;
  date: string | null;
}
export interface Bucket {
  key: string;
  value: number;
  personIds: string[];
  recordIds: string[];
}
export interface Metric {
  id: string;
  topic: Topic;
  method: string;
  denominator: number;
  included: number;
  missing: number;
  excluded: number;
  reasons: Record<string, number>;
  buckets: Bucket[];
}
export interface Report {
  metrics: Metric[];
  people: number;
  placeholders: number;
  ids: string[];
}
export interface Snapshot {
  primary: Report;
  comparison?: Report;
  overlap: number;
  asOf: string;
}
export type PublicMetric = Omit<Metric, "buckets"> & {
  buckets: Omit<Bucket, "personIds" | "recordIds">[];
};
export function publicMetric(m: Metric | PublicMetric): PublicMetric {
  return { ...m, buckets: m.buckets.map(({ key, value }) => ({ key, value })) };
}
export const relationKey = (a: string, b: string) => [a, b].sort().join(":");
