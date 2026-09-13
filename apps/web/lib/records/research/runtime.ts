import "server-only";
import { Client, Receiver } from "@upstash/qstash";
import { serviceSupabase } from "@/lib/supabase/service";
import { ResearchError } from "./access";

export const researchEnabled = () =>
  process.env.RECORDS_RESEARCH_ENABLED === "true";
export function queueConfigured() {
  return !!(
    process.env.QSTASH_TOKEN &&
    process.env.QSTASH_CURRENT_SIGNING_KEY &&
    process.env.QSTASH_NEXT_SIGNING_KEY &&
    process.env.RECORDS_WORKER_URL
  );
}
export async function dispatchJob(jobId: string) {
  if (!queueConfigured()) throw new ResearchError("queue_not_configured", 503);
  const url = new URL(process.env.RECORDS_WORKER_URL!);
  if (url.protocol !== "https:" || url.username || url.password)
    throw new ResearchError("invalid_worker_url", 503);
  const { data: job, error } = await serviceSupabase()
    .from("research_jobs")
    .select("generation,status")
    .eq("id", jobId)
    .maybeSingle();
  if (error || !job) throw new ResearchError("job_not_found", 503);
  if (!["queued", "running"].includes(job.status)) return;
  await new Client({
    token: process.env.QSTASH_TOKEN!,
    baseUrl: process.env.QSTASH_URL,
    retry: { retries: 1 },
  }).publishJSON({
    url: url.href,
    body: { jobId, generation: job.generation },
    retries: 3,
    headers: process.env.VERCEL_AUTOMATION_BYPASS_SECRET
      ? { "x-vercel-protection-bypass": process.env.VERCEL_AUTOMATION_BYPASS_SECRET }
      : undefined,
  });
  // Scheduling is best effort. The due DB row survives publish failures and recovery republishes it.
  await serviceSupabase()
    .from("research_jobs")
    .update({ dispatch_after: new Date(Date.now() + 60000).toISOString() })
    .eq("id", jobId)
    .eq("status", "queued");
}
export async function verifyDelivery(body: string, signature: string) {
  if (!queueConfigured() || !signature) return false;
  try {
    return await new Receiver({
      currentSigningKey: process.env.QSTASH_CURRENT_SIGNING_KEY!,
      nextSigningKey: process.env.QSTASH_NEXT_SIGNING_KEY!,
    }).verify({ body, signature, url: process.env.RECORDS_WORKER_URL! });
  } catch {
    return false;
  }
}

export const researchV2Enabled = () => process.env.RECORDS_RESEARCH_V2_ENABLED === "true";
