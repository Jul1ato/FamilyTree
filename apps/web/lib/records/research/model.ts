import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { attemptAccounting } from "./accounting";
import { complete, type CompleteRequest } from "@/lib/ai/complete";

// Reviewed 2026-09-09: Sonnet 5 $2/$10 and GPT-5.1 $1.25/$10 per
// million input/output tokens. Reserve BOTH attempts: a timeout can be billed.
// No cache writes, SDK retries or server-selected fallback models are permitted.
// UTF-8 bytes conservatively bound text tokens; include schema and 4096 tokens
// of protocol/structured-output overhead. Reject overlarge requests before spend.
export function researchCallReservation(req: CompleteRequest): number {
  if (req.messages.some((m) => typeof m.content !== "string"))
    throw new Error("research_text_only");
  if (
    !Number.isInteger(req.maxTokens) ||
    req.maxTokens < 1 ||
    req.maxTokens > 3200
  )
    throw new Error("research_output_limit");
  const inputBound =
    Buffer.byteLength(
      JSON.stringify({
        system: req.system,
        messages: req.messages,
        schema: req.jsonSchema,
      }),
      "utf8",
    ) + 4096;
  if (inputBound > 64000) throw new Error("context_budget_reached");
  return Math.ceil((inputBound * 3.25 + req.maxTokens * 20) / 10000);
}

export async function budgetedResearchCompletion(
  req: CompleteRequest,
  site: string,
  reserve: (cents: number) => Promise<void>,
  accounting?: { db: SupabaseClient; job: string; token: string },
) {
  const limit = Number(process.env.RECORDS_MODEL_CALL_CEILING_CENTS);
  if (!Number.isInteger(limit) || limit <= 0 || limit > 300)
    throw new Error("model_cost_ceiling_not_configured");
  const cents = researchCallReservation(req);
  if (!accounting && cents > limit)
    throw new Error("model_cost_ceiling_exceeded");
  await reserve(accounting ? 0 : cents);
  return complete(
    {
      ...req,
      model: "claude-sonnet-5",
      openaiModel: "gpt-5.1-2025-11-13",
      serverFallback: false,
      strictSchema: true,
      cacheSystem: false,
      maxRetries: 0,
      timeoutMs: 35000,
    },
    site,
    accounting
      ? attemptAccounting(accounting.db, accounting.job, accounting.token, req)
      : undefined,
  );
}
