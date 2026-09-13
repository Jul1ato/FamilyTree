import type {
  AiUsage,
  CompleteRequest,
  CompleteResult,
} from "@/lib/ai/complete";

// USD billionths, integer arithmetic. Verified 2026-09-11 against:
// https://developers.openai.com/api/docs/models/gpt-5.1
// https://platform.claude.com/docs/en/about-claude/pricing
export const PRICING_VERSION = "2026-09-11-standard";
export const PRICES = {
  "claude-sonnet-5": {
    input: 2000,
    output: 10000,
    cacheRead: 200,
    cacheWrite: 2500,
  },
  "gpt-5.1-2025-11-13": {
    input: 1250,
    output: 10000,
    cacheRead: 125,
    cacheWrite: 0,
  },
} as const;
export type PricedModel = keyof typeof PRICES;
export function pricedModel(model: string): PricedModel {
  if (!(model in PRICES)) throw new Error("unpriced_model");
  return model as PricedModel;
}
export function usageCost(model: string, usage: AiUsage): number {
  const rates = PRICES[pricedModel(model)];
  if (Object.values(usage).some((n) => !Number.isSafeInteger(n) || n < 0))
    throw new Error("invalid_usage");
  // OpenAI includes cached input in prompt_tokens; Anthropic reports it separately.
  const input = model.startsWith("gpt-")
    ? usage.input - usage.cacheRead
    : usage.input;
  if (input < 0) throw new Error("invalid_usage");
  return (
    input * rates.input +
    usage.output * rates.output +
    usage.cacheRead * rates.cacheRead +
    usage.cacheWrite * rates.cacheWrite
  );
}
export function attemptReservation(
  req: CompleteRequest,
  model: string,
): number {
  const rates = PRICES[pricedModel(model)];
  const bytes =
    new TextEncoder().encode(
      JSON.stringify({
        system: req.system,
        messages: req.messages,
        schema: req.jsonSchema,
      }),
    ).length + 4096;
  if (
    req.messages.some((m) => typeof m.content !== "string") ||
    bytes > 64000 ||
    !Number.isInteger(req.maxTokens) ||
    req.maxTokens < 1 ||
    req.maxTokens > 3200
  )
    throw new Error("context_budget_reached");
  return bytes * rates.input + req.maxTokens * rates.output;
}
export function settlement(
  model: string,
  result: CompleteResult | null,
  error?: unknown,
) {
  if (result?.usageKnown)
    return {
      cost: usageCost(model, result.usage),
      outcome: result.refusal ? "refused" : "succeeded",
    };
  // Only explicit pre-generation rejection is safely free. Timeouts/5xx/missing usage remain pending.
  const status = (error as { status?: number } | undefined)?.status;
  if ([400, 401, 403, 404, 422, 429].includes(status ?? 0))
    return { cost: 0, outcome: "rejected" };
  return { cost: null, outcome: "unknown" };
}
export const formatResearchCost = (nanos: number) =>
  `$${(nanos / 1e9).toFixed(2)}`;
