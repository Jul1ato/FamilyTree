import {
  scheduleDiscoveries,
  prepareFinishedBranches,
} from "@/lib/records/branches/automatic";
import { serviceSupabase } from "@/lib/supabase/service";
import { cronSecretOk } from "@/lib/digest/cron-auth";
import {
  dispatchJob,
  researchEnabled,
  queueConfigured,
} from "@/lib/records/research/runtime";
export const maxDuration = 60;
export async function GET(req: Request) {
  const authorization = req.headers.get("authorization");
  const secrets = [process.env.RECORDS_CRON_SECRET, process.env.CRON_SECRET];
  if (!secrets.some((secret) => secret && cronSecretOk(authorization, secret)))
    return new Response("Unauthorized", { status: 401 });
  if (!researchEnabled() || !queueConfigured())
    return Response.json({ ok: true, enabled: false });
  const db = serviceSupabase(),
    now = new Date().toISOString();
  let dispatched = 0;
  let branchRecoveryFailed = false;
  try {
    await prepareFinishedBranches();
    await scheduleDiscoveries();
  } catch {
    branchRecoveryFailed = true;
  }
  const { data: watches, error: watchError } = await db
    .from("research_watches")
    .select("*")
    .eq("enabled", true)
    .lte("next_run_at", now)
    .limit(10);
  if (watchError) return Response.json({ ok: false }, { status: 503 });
  for (const watch of watches ?? []) {
    const { error } = await db.rpc("research_schedule_watch", {
      p_id: watch.id,
    });
    if (error) return Response.json({ ok: false }, { status: 503 });
  }
  const { data: jobs, error } = await db
    .from("research_jobs")
    .select("id")
    .in("status", ["queued", "running"])
    .lte("dispatch_after", now)
    .or(`lease_until.is.null,lease_until.lt.${now}`)
    .limit(20);
  if (error) return Response.json({ ok: false }, { status: 503 });
  for (const job of jobs ?? []) {
    try {
      await dispatchJob(job.id);
      dispatched++;
    } catch {
      /* Remains due for the next recovery sweep. */
    }
  }
  return Response.json(
    {
      ok: !branchRecoveryFailed,
      dispatched,
      ...(branchRecoveryFailed ? { error: "branch_recovery_failed" } : {}),
    },
    { status: branchRecoveryFailed ? 503 : 200 },
  );
}
