import { z } from "zod";
import type { ProviderHit } from "../providers/types";
import type { ReviewPlan } from "../plan";

export const SearchQuery = z
  .object({
    provider: z.enum(["openarch", "wikitree", "szukaj", "geneteka"]).nullable().default(null),
    text: z.string().trim().min(1).max(300),
    mode: z.enum(["records", "fulltext", "trees"]).default("records"),
    archive: z
      .string()
      .max(50)
      .describe(
        "Holding archive code from retrieved metadata; empty means all archives. Never use the provider name openarch or Open Archives here.",
      )
      .default(""),
    sourceType: z.string().max(100).default(""),
    place: z.string().max(100).default(""),
    birthPlace: z.string().max(100).default(""),
    role: z.string().max(80).default(""),
    country: z
      .string()
      .max(3)
      .describe(
        "ISO country code, e.g. NL or BE; empty string means no country filter.",
      )
      .default(""),
    yearFrom: z.number().int().min(1000).max(2200).nullable().default(null),
    yearTo: z.number().int().min(1000).max(2200).nullable().default(null),
    archiveNumber: z.string().max(80).default(""),
    inventory: z.string().max(80).default(""),
    // Literal values survive JSON Schema export, so the model sees the
    // same allowed values as runtime validation (0 is not an archive sort).
    sort: z.literal([-6, -5, -4, -3, -2, -1, 1, 2, 3, 4, 5, 6]).default(4),
    start: z.number().int().min(0).max(100000).default(0),
    size: z.number().int().min(1).max(50).default(20),
  })
  .refine(
    (q) => q.yearFrom === null || q.yearTo === null || q.yearFrom <= q.yearTo,
    "Invalid year range",
  );
export type SearchQuery = z.infer<typeof SearchQuery>;
export interface SearchHit extends ProviderHit {
  indexedAt?: string;
  key: string;
  archive: string;
  origin: "index" | "transcription" | "external_tree";
  locator: string;
}
export interface SearchPage {
  hits: SearchHit[];
  total: number | null;
  next: number | null;
  status: "complete" | "partial" | "unavailable";
  warnings: string[];
  facets: Record<string, unknown[]>;
}
export interface Evidence {
  superseded?: boolean;
  id: string;
  hit: SearchHit;
  plan: ReviewPlan | null;
  version: number;
  derivedFrom?: string;
  hintId?: string;
  claims: Array<{
    id: string;
    ref: string;
    field: string;
    original: string;
    uncertainty: string;
  }>;
}
export const Assessment = z.object({
  mentionRef: z.string().max(100),
  candidateId: z.string().uuid().nullable(),
  status: z.enum(["possible", "conflicting", "insufficient"]),
  evidenceIds: z.array(z.string().max(180)).max(30),
  conflicts: z.array(z.string().max(600)).max(10),
  explanation: z.string().max(1800),
  alternatives: z.array(z.string().uuid()).max(10),
  nextQuestion: z.string().max(600),
});
export type Assessment = z.infer<typeof Assessment>;
export interface ResearchState {
  watchScan?: { jobId: string; pending: SearchQuery[]; freshKeys: string[] };
  hits: SearchHit[];
  searches: Array<{
    query: SearchQuery;
    status: SearchPage["status"];
    count: number;
    next: number | null;
    warnings: string[];
  }>;
  assessments: Array<Assessment & { evidenceId: string; version: number }>;
  messages: Array<{ role: "user" | "assistant"; text: string }>;
  familyHypotheses?: Array<{
    evidenceId: string;
    assignments: Record<string, string | null>;
    contradictions: string[];
  }>;
  pendingRead?: string;
  notes: string;
  translations?: Array<{
    evidenceId: string;
    version: number;
    language: string;
    text: string;
  }>;
  outcome: string;
}
export interface Investigation {
  id: string;
  tree_id: string;
  created_by: string;
  title: string;
  person_id: string | null;
  revision: number;
  status: string;
  state: ResearchState;
  created_at: string;
  updated_at: string;
}
export const emptyState = (): ResearchState => ({
  hits: [],
  searches: [],
  assessments: [],
  messages: [],
  notes: "",
  outcome: "",
});
export const LIMITS = {
  standard: { searches: 6, hydrations: 10, models: 8, cents: 50 },
  deep: { searches: 30, hydrations: 50, models: 24, cents: 300 },
} as const;
export const ENGINE_VERSION = "records-2026-09-v1";
