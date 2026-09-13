import "server-only";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AttemptLifecycle, CompleteRequest } from "@/lib/ai/complete";
import { attemptReservation, PRICING_VERSION, settlement } from "./cost";
import logger from "@/lib/logger";
export function attemptAccounting(
  db: SupabaseClient,
  job: string,
  token: string,
  req: CompleteRequest,
): AttemptLifecycle {
  const models = new Map<string, string>();
  return {
    async before(provider, model) {
      const id = randomUUID(),
        reserved = attemptReservation(req, model);
      const ceiling = Number(process.env.RECORDS_MODEL_CALL_CEILING_CENTS);
      if (!Number.isInteger(ceiling) || ceiling <= 0 || ceiling > 300)
        throw new Error("model_cost_ceiling_not_configured");
      if (reserved > ceiling * 1e7)
        throw new Error("model_cost_ceiling_exceeded");
      const { data, error } = await db.rpc("research_attempt_reserve", {
        p_job: job,
        p_token: token,
        p_attempt: id,
        p_provider: provider,
        p_model: model,
        p_pricing: PRICING_VERSION,
        p_reserved: reserved,
      });
      if (error || data !== "ok")
        throw new Error(
          error ? "accounting_unavailable" : (data ?? "budget_reached"),
        );
      models.set(id, model);
      return id;
    },
    async after(id, result, failure) {
      const model = models.get(id)!;
      const requestId =
        result?.requestId ??
        (failure as { request_id?: string; requestID?: string } | undefined)
          ?.request_id ??
        (failure as { requestID?: string } | undefined)?.requestID ??
        null;
      const settled =
        result?.model && result.model !== model
          ? { cost: null, outcome: "unknown" }
          : settlement(model, result, failure);
      // The attempt ID is the durable settlement authority; no live worker lease is needed.
      for (let n = 0; n < 2; n++) {
        const { error } = await db.rpc("research_attempt_settle", {
          p_attempt: id,
          p_cost: settled.cost,
          p_outcome: settled.outcome,
          p_usage: result?.usageKnown ? result.usage : null,
          p_request: requestId,
        });
        if (!error) return;
      }
      logger.error(
        { job, attempt: id },
        "research settlement failed; reservation retained",
      );
      throw new Error("accounting_unavailable");
    },
  };
}
