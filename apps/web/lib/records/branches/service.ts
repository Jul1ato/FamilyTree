import "server-only";
import { randomUUID } from "node:crypto";
import { serviceSupabase } from "@/lib/supabase/service";
import { evidenceFor } from "../research/service";
import { ResearchError } from "../research/access";
import type { Investigation } from "../research/contracts";
import { extractionToPlan } from "../to-plan";
import { workerContext } from "../research/engine";
import { reconstructBranch } from "./reconstruct";
import {
  emptyBranchSelections,
  type BranchRow,
  type BranchSelections,
} from "./contracts";
import { branchOperations } from "./selection";

export const branchesEnabled = () =>
  process.env.RECORDS_BRANCH_DISCOVERY_ENABLED === "true";
export async function prepareBranch(
  i: Investigation,
  split: string[] = [],
  refresh = false,
  merge: string[] = [],
) {
  const db = serviceSupabase();
  const [tree, evidenceRevision, known] = await Promise.all([
    db.rpc("branch_tree_revision", { p_tree: i.tree_id }),
    db.rpc("branch_evidence_revision", { p_id: i.id }),
    db
      .from("branch_proposals")
      .select("*")
      .eq("investigation_id", i.id)
      .in("status", ["review", "deferred", "stale"])
      .maybeSingle(),
  ]);
  if (tree.error || evidenceRevision.error || known.error)
    throw new ResearchError("branch_unavailable", 503);
  if (!i.person_id) throw new ResearchError("deceased_person_required");
  // Never reset a user's saved decisions during background recovery.
  if (
    known.data &&
    known.data.status !== "stale" &&
    !split.length &&
    !merge.length &&
    known.data.tree_revision === tree.data &&
    known.data.evidence_revision === evidenceRevision.data
  )
    return known.data as BranchRow;
  if (known.data && !refresh) {
    await db
      .from("branch_proposals")
      .update({ status: "stale" })
      .eq("id", known.data.id)
      .eq("version", known.data.version);
    return null;
  }
  const context = await workerContext(i.tree_id);
  const evidence = await evidenceFor(db, i.id);
  // Refresh tree candidates from the same preserved source reading; do not rewrite evidence.
  const current = evidence.map((e) =>
    e.plan
      ? {
          ...e,
          plan: extractionToPlan({
            record: e.plan.record,
            provenance: e.plan.provenance,
            persons: context.persons,
            archiveScan: e.plan.archiveScan,
          }),
        }
      : e,
  );
  const separated = [
    ...new Set([...(known.data?.proposal.separatedMentions ?? []), ...split]),
  ];
  const merged: string[][] = (known.data?.proposal.mergedMentions ?? [])
    .map((refs: string[]) => refs.filter((ref) => !separated.includes(ref)))
    .filter((refs: string[]) => refs.length > 1);
  if (merge.length) {
    const groups = (known.data?.proposal.identities ?? []).filter(
      (identity: { id: string }) => merge.includes(identity.id),
    );
    if (groups.length !== 2) throw new ResearchError("unknown_identity_group");
    const refs = groups.flatMap(
      (identity: { mentions: Array<{ evidenceId: string; ref: string }> }) =>
        identity.mentions.map((m) => `${m.evidenceId}:${m.ref}`),
    );
    merged.push(refs);
    for (const ref of refs) {
      const index = separated.indexOf(ref);
      if (index >= 0) separated.splice(index, 1);
    }
  }
  let proposal;
  try {
    proposal = reconstructBranch(current, i.person_id, separated, merged);
  } catch {
    throw new ResearchError("conflicting_participants_cannot_merge");
  }
  if (!proposal.identities.length || !proposal.relations.length) return null;
  const selections = emptyBranchSelections(proposal);
  const { data, error } = await db.rpc("branch_save", {
    p_id: known.data?.id ?? randomUUID(),
    p_investigation: i.id,
    p_version: known.data?.version ?? 0,
    p_tree_revision: tree.data,
    p_evidence_revision: evidenceRevision.data,
    p_proposal: proposal,
    p_selections: selections,
    p_operations: [],
  });
  if (error) throw new ResearchError("branch_changed_refresh", 409);
  return data as BranchRow;
}
export async function saveBranch(row: BranchRow, selections: BranchSelections) {
  const db = serviceSupabase();
  const { data: stored, error } = await db
    .from("branch_proposals")
    .select("tree_revision,evidence_revision")
    .eq("id", row.id)
    .single();
  if (error) throw new ResearchError("branch_unavailable", 503);
  let operations: ReturnType<typeof branchOperations> = [],
    validation: string | null = null;
  try {
    operations = branchOperations(row.proposal, selections);
  } catch (e) {
    validation = (e as Error).message;
  }
  const { data, error: saveError } = await db.rpc("branch_save", {
    p_id: row.id,
    p_investigation: row.investigation_id,
    p_version: row.version,
    p_tree_revision: stored.tree_revision,
    p_evidence_revision: stored.evidence_revision,
    p_proposal: row.proposal,
    p_selections: selections,
    p_operations: operations,
  });
  if (saveError) throw new ResearchError("branch_changed_refresh", 409);
  return { branch: data as BranchRow, validation };
}
