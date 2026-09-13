import "server-only";
import { APIConnectionError, APIError } from "@anthropic-ai/sdk";
import type OpenAI from "openai";
import {
  APIConnectionError as OpenAIAPIConnectionError,
  APIError as OpenAIAPIError,
} from "openai";
import {
  getAnthropic,
  anthropicConfigured,
  AI_MODEL,
  AI_BETAS,
} from "./client";
import { getOpenAI, openaiConfigured, openaiModel } from "./openai";
import logger from "@/lib/logger";

// The one `messages.create`-shaped entry point, with an OpenAI retry for
// AVAILABILITY failures only.
//
// A refusal is an answer, not an outage: `stop_reason === "refusal"` (or
// OpenAI's `message.refusal`) is returned as-is and NEVER re-asked of the
// other provider. Laundering a policy decline through a second model
// would be the one thing worse than not having a fallback at all.
//
// Anthropic stays primary and required — aiConfigured() in client.ts is
// unchanged, and every call site's not_configured/ai_failed HTTP
// contract is unchanged too. OpenAI is consulted only when the Anthropic
// call itself fails to complete: a network error, a 429, or a 5xx
// (including 529 "overloaded"). A 400/401/403/404 is an operator or
// caller problem — retrying it against a different provider would hide
// a bad key or a malformed request rather than surface it.

export interface AiContentText {
  type: "text";
  text: string;
}
export interface AiContentImage {
  type: "image";
  mediaType: "image/jpeg" | "image/png" | "image/webp";
  base64: string;
}
export type AiContent = string | Array<AiContentText | AiContentImage>;
export interface AiMessage {
  role: "user" | "assistant";
  content: AiContent;
}

export interface CompleteRequest {
  system: string;
  messages: AiMessage[];
  maxTokens: number;
  effort?: "low" | "medium" | "high";
  /** Structured output. Anthropic: output_config.format json_schema.
   *  OpenAI: response_format json_schema (strict: false — the existing
   *  schemas don't guarantee strict-mode shape, and every caller already
   *  validates the parsed JSON defensively). */
  jsonSchema?: Record<string, unknown>;
  /** Opt in only for schemas with required fields and closed objects. */
  strictSchema?: boolean;
  /** Anthropic model override — defaults to AI_MODEL. */
  model?: string;
  /** Pin the backup model when the caller reserves a specific cost bound. */
  openaiModel?: string;
  /** Disable unpriced server-selected models for budgeted research. */
  serverFallback?: boolean;
  /** Wrap system as a cached content block on the Anthropic path (the
   *  shape reunion and chat both need). No OpenAI equivalent — ignored
   *  there, the string is simply sent as the system message. */
  cacheSystem?: boolean;
  /** Per-request ceiling on how long one provider call may take, and how
   *  many times the SDK may retry it before giving up.
   *
   *  Both SDKs default to a 10-minute timeout with 2 retries, which is
   *  reasonable for a background job and much too patient for a route
   *  the caller is waiting on: a single slow call can blow a route's
   *  whole maxDuration before the fallback provider is ever reached.
   *  Call sites that answer a waiting user set these; the ones that run
   *  on a cron leave them off and keep the SDK defaults. */
  timeoutMs?: number;
  maxRetries?: number;
}

export interface AiUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface CompleteResult {
  provider: "anthropic" | "openai";
  model?: string;
  requestId?: string;
  usageKnown?: boolean;
  refusal: boolean;
  /** "" when refusal is true. */
  text: string;
  usage: AiUsage;
}

/** Network error, 429, or ≥500 (incl. 529 "overloaded"). Transient: the
 *  provider is fine, it just couldn't serve this request right now. */
export function isAvailabilityError(err: unknown): boolean {
  if (
    err instanceof APIConnectionError ||
    err instanceof OpenAIAPIConnectionError
  ) {
    return true;
  }
  if (err instanceof APIError || err instanceof OpenAIAPIError) {
    return (
      err.status === 429 ||
      (typeof err.status === "number" && err.status >= 500)
    );
  }
  return false;
}

/** The provider refuses to serve THIS ACCOUNT at all: a revoked key
 *  (401), a permission problem (403), or a 400 whose message is about
 *  the organization, billing, credit or quota rather than the request.
 *
 *  Not transient, and not a bug in our request — which is exactly the
 *  case a configured backup provider exists for. A hobby project's
 *  realistic outage is a disabled org or an empty credit balance, not a
 *  529. (Verified the hard way: "This organization has been disabled."
 *  arrives as a 400, took the whole AI surface down, and the fallback
 *  sat there unused because 400s were classified as operator error.)
 *
 *  A 400 that is genuinely about the REQUEST still throws — OpenAI would
 *  fail on it too, and masking it would hide a real bug. */
export function isAccountRejectedError(err: unknown): boolean {
  if (err instanceof APIError || err instanceof OpenAIAPIError) {
    if (err.status === 401 || err.status === 403) return true;
    if (err.status === 400) {
      // Both halves matter. The SDK builds `.message` from the response
      // body, so it usually already contains the provider's own words —
      // but reading `.error` as well means this doesn't depend on how
      // that string happens to be formatted.
      const haystack = [
        String((err as { message?: unknown }).message ?? ""),
        safeStringify((err as { error?: unknown }).error),
      ]
        .join(" ")
        .toLowerCase();
      return /organization|billing|credit|quota|suspend|disabl|deactivat/.test(
        haystack,
      );
    }
  }
  return false;
}

function safeStringify(value: unknown): string {
  if (typeof value === "string") return value;
  if (!value) return "";
  try {
    return JSON.stringify(value);
  } catch {
    return "";
  }
}

export type FallbackReason = "availability" | "account" | null;

/** Why (or whether) a failed primary call should be retried on the
 *  backup provider. Shared with tool-fallback.ts so the chat loop and
 *  the plain completion path can never disagree about it. */
export function fallbackReason(err: unknown): FallbackReason {
  if (isAvailabilityError(err)) return "availability";
  if (isAccountRejectedError(err)) return "account";
  return null;
}

function anthropicImageSource(img: AiContentImage) {
  return {
    type: "base64" as const,
    media_type: img.mediaType,
    data: img.base64,
  };
}

function toAnthropicContent(content: AiContent) {
  if (typeof content === "string") return content;
  return content.map((block) =>
    block.type === "text"
      ? { type: "text" as const, text: block.text }
      : { type: "image" as const, source: anthropicImageSource(block) },
  );
}

/** The per-request options both SDKs take as their second argument.
 *  Empty unless this call site asked for a ceiling, so every existing
 *  caller keeps the SDK defaults it has always had. */
function requestOptions(req: CompleteRequest) {
  return {
    ...(req.timeoutMs !== undefined ? { timeout: req.timeoutMs } : {}),
    ...(req.maxRetries !== undefined ? { maxRetries: req.maxRetries } : {}),
  };
}

async function completeAnthropic(
  req: CompleteRequest,
): Promise<CompleteResult> {
  const anthropic = getAnthropic();
  const message = await anthropic.beta.messages.create(
    {
      model: req.model ?? AI_MODEL,
      max_tokens: req.maxTokens,
      ...(req.serverFallback === false
        ? {}
        : { betas: [...AI_BETAS], fallbacks: "default" as const }),
      system: req.cacheSystem
        ? [
            {
              type: "text",
              text: req.system,
              cache_control: { type: "ephemeral" },
            },
          ]
        : req.system,
      output_config: {
        ...(req.effort ? { effort: req.effort } : {}),
        ...(req.jsonSchema
          ? { format: { type: "json_schema" as const, schema: req.jsonSchema } }
          : {}),
      },
      messages: req.messages.map((m) => ({
        role: m.role,
        content: toAnthropicContent(m.content),
      })),
    },
    requestOptions(req),
  );

  const text = message.content
    .filter(
      (b): b is typeof b & { type: "text"; text: string } => b.type === "text",
    )
    .map((b) => b.text)
    .join("\n")
    .trim();

  return {
    provider: "anthropic",
    model: message.model,
    requestId: message.id,
    usageKnown: !!message.usage,
    refusal: message.stop_reason === "refusal",
    text: message.stop_reason === "refusal" ? "" : text,
    usage: {
      input: message.usage.input_tokens ?? 0,
      output: message.usage.output_tokens ?? 0,
      cacheRead: message.usage.cache_read_input_tokens ?? 0,
      cacheWrite: message.usage.cache_creation_input_tokens ?? 0,
    },
  };
}

function toOpenAIContent(
  content: AiContent,
):
  | string
  | Array<
      | { type: "text"; text: string }
      | { type: "image_url"; image_url: { url: string } }
    > {
  if (typeof content === "string") return content;
  return content.map((block) =>
    block.type === "text"
      ? { type: "text" as const, text: block.text }
      : {
          type: "image_url" as const,
          image_url: { url: `data:${block.mediaType};base64,${block.base64}` },
        },
  );
}

async function completeOpenAI(req: CompleteRequest): Promise<CompleteResult> {
  const openai = getOpenAI();
  const completion = await openai.chat.completions.create(
    {
      model: req.openaiModel ?? openaiModel(),
      max_completion_tokens: req.maxTokens,
      ...(req.effort ? { reasoning_effort: req.effort } : {}),
      ...(req.jsonSchema
        ? {
            response_format: {
              type: "json_schema" as const,
              json_schema: {
                name: "response",
                schema: req.jsonSchema,
                strict: req.strictSchema ?? false,
              },
            },
          }
        : {}),
      messages: [
        { role: "system" as const, content: req.system },
        ...req.messages.map((m) => ({
          role: m.role,
          content: toOpenAIContent(m.content),
        })),
      ] as OpenAI.ChatCompletionMessageParam[],
    },
    requestOptions(req),
  );

  const choice = completion.choices[0];
  return {
    provider: "openai",
    model: completion.model,
    requestId: completion.id,
    usageKnown: !!completion.usage,
    refusal: !!choice?.message.refusal,
    text: (choice?.message.content ?? "").trim(),
    usage: {
      input: completion.usage?.prompt_tokens ?? 0,
      output: completion.usage?.completion_tokens ?? 0,
      cacheRead: completion.usage?.prompt_tokens_details?.cached_tokens ?? 0,
      cacheWrite: 0,
    },
  };
}

export interface AttemptLifecycle {
  before(provider: CompleteResult["provider"], model: string): Promise<string>;
  after(
    id: string,
    result: CompleteResult | null,
    error?: unknown,
  ): Promise<void>;
}
export async function complete(
  req: CompleteRequest,
  site: string,
  lifecycle?: AttemptLifecycle,
): Promise<CompleteResult> {
  async function attempt(provider: CompleteResult["provider"]) {
    const model =
      provider === "anthropic"
        ? (req.model ?? AI_MODEL)
        : (req.openaiModel ?? openaiModel());
    // Accounting failures must never trigger another paid provider attempt.
    const id = await lifecycle?.before(provider, model);
    let result: CompleteResult;
    try {
      result = await (provider === "anthropic"
        ? completeAnthropic(req)
        : completeOpenAI(req));
    } catch (error) {
      if (id) await lifecycle!.after(id, null, error);
      return { error };
    }
    if (id) await lifecycle!.after(id, result);
    return { result };
  }
  if (!anthropicConfigured() && openaiConfigured()) {
    const response = await attempt("openai");
    if (response.error) throw response.error;
    return response.result!;
  }
  const primary = await attempt("anthropic");
  if (primary.result) return primary.result;
  const reason = fallbackReason(primary.error);
  if (!reason || !openaiConfigured()) throw primary.error;
  logFallback(primary.error, site, reason);
  const backup = await attempt("openai");
  if (backup.error) throw backup.error;
  return backup.result!;
}

/** An account rejection is logged at ERROR, not warn: it means the
 *  primary provider is dead for this installation and every call from
 *  here on is quietly being paid for at the backup. That must be
 *  findable in the logs, not blend into the noise. */
export function logFallback(
  err: unknown,
  site: string,
  reason: FallbackReason,
): void {
  if (reason === "account") {
    logger.error(
      { err, site },
      "ai: anthropic REJECTED THIS ACCOUNT (disabled org, revoked key, or no credit) — falling back to openai. The primary provider needs attention.",
    );
  } else {
    logger.warn(
      { err, site },
      "ai: anthropic unavailable — falling back to openai",
    );
  }
}
