import { z } from "zod";
import type { Evidence } from "../research/contracts";
import type { ReviewPlan, MatchCandidate } from "../plan";

export interface BranchIdentity {
  id: string;
  name: string;
  mentions: Array<{ evidenceId: string; ref: string }>;
  candidates: MatchCandidate[];
  alternatives: string[];
  conflicts: string[];
  fields: Record<
    string,
    Array<{ evidenceId: string; value: string | boolean }>
  >;
}
export interface BranchProposal {
  schemaVersion: 1;
  separatedMentions: string[];
  mergedMentions: string[][];
  anchorId: string;
  identities: BranchIdentity[];
  sources: Evidence[];
  relations: Array<
    ReviewPlan["relations"][number] & {
      id: string;
      evidenceId: string;
      claimIds: string[];
    }
  >;
  events: Array<
    ReviewPlan["events"][number] & { id: string; evidenceId: string }
  >;
  warnings: string[];
  originCount: number;
}
export const BranchSelections = z.object({
  identities: z.record(
    z.string().max(150),
    z.object({
      decision: z.enum(["unresolved", "create", "match", "skip"]),
      personId: z.string().uuid().nullable(),
      // A chosen field references an actual mention's source, never a browser value.
      fields: z.record(z.string().max(40), z.string().uuid()),
      overwrite: z.array(z.string().max(40)).max(15),
      confirmed: z.boolean(),
    }),
  ),
  relations: z.array(z.string().max(150)).max(160),
  events: z.array(z.string().max(150)).max(160),
});
export type BranchSelections = z.infer<typeof BranchSelections>;
export interface BranchRow {
  id: string;
  investigation_id: string;
  version: number;
  status:
    | "review"
    | "deferred"
    | "approved"
    | "undone"
    | "partially_undone"
    | "stale";
  proposal: BranchProposal;
  selections: BranchSelections;
  result: { resolved?: Record<string, string> } | null;
}
export function emptyBranchSelections(p: BranchProposal): BranchSelections {
  return {
    identities: Object.fromEntries(
      p.identities.map((i) => [
        i.id,
        {
          decision: "unresolved",
          personId: null,
          fields: Object.fromEntries(
            Object.entries(i.fields)
              .filter(
                ([, v]) => new Set(v.map((x) => String(x.value))).size === 1,
              )
              .map(([f, v]) => [f, v[0].evidenceId]),
          ),
          overwrite: [],
          confirmed: false,
        },
      ]),
    ),
    relations: [],
    events: [],
  };
}
