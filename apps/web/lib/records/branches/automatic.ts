import "server-only";
import { serviceSupabase } from "@/lib/supabase/service";
import { workerContext } from "../research/engine";
import { discoveryPriority } from "./priority";
import { branchesEnabled, prepareBranch } from "./service";
import type { Investigation } from "../research/contracts";
export async function scheduleDiscoveries(treeId?: string) {
  if (!branchesEnabled()) return;
  const db = serviceSupabase();
  let q = db
    .from("branch_discovery_settings")
    .select("tree_id")
    .eq("enabled", true)
    .lte("next_scan_at", new Date().toISOString())
    .order("next_scan_at")
    .limit(10);
  if (treeId) q = q.eq("tree_id", treeId);
  const { data, error } = await q;
  if (error) throw new Error("discovery_settings_unavailable");
  for (const setting of data ?? []) {
    const context = await workerContext(setting.tree_id);
    const [past, tree] = await Promise.all([
      db
        .from("research_investigations")
        .select("person_id")
        .eq("tree_id", setting.tree_id)
        .limit(20000),
      db
        .from("trees")
        .select("home_person_id")
        .eq("id", setting.tree_id)
        .single(),
    ]);
    if (past.error || tree.error)
      throw new Error("discovery_context_unavailable");
    const candidate = discoveryPriority(
      context.persons,
      context.relations,
      new Set((past.data ?? []).map((i) => i.person_id)),
      tree.data.home_person_id,
    )[0];
    if (candidate) {
      const { error } = await db.rpc("branch_schedule", {
        p_tree: setting.tree_id,
        p_person: candidate.personId,
        p_watch: null,
      });
      if (error) throw new Error("discovery_schedule_failed");
    }
    await db
      .from("branch_discovery_settings")
      .update({ next_scan_at: new Date(Date.now() + 86400000).toISOString() })
      .eq("tree_id", setting.tree_id);
  }
}
/** Recovery can prepare completed/partial investigations even if a worker crashed after its checkpoint. */
export async function prepareFinishedBranches() {
  if (!branchesEnabled()) return;
  const db = serviceSupabase();
  const { data, error } = await db
    .from("research_investigations")
    .select("*")
    .in("status", ["complete", "partial"])
    .is("branch_prepared_at", null)
    .order("updated_at", { ascending: true })
    .limit(10);
  if (error) throw new Error("investigations_unavailable");
  for (const i of data ?? []) {
    const { data: approved, error } = await db
      .from("branch_proposals")
      .select("id")
      .eq("investigation_id", i.id)
      .in("status", ["approved", "undone", "partially_undone"])
      .limit(1);
    if (error) throw new Error("branches_unavailable");
    try {
      if (!approved?.length) await prepareBranch(i as Investigation);
      await db
        .from("research_investigations")
        .update({ branch_prepared_at: new Date().toISOString() })
        .eq("id", i.id)
        .eq("revision", i.revision);
    } catch {
      // Retry on the next sweep without preventing other completed work from being delivered.
    }
  }
}
