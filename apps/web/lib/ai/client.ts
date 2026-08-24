import "server-only";
import Anthropic from "@anthropic-ai/sdk";

// The one place an Anthropic client is constructed.
//
// `server-only` is the compile-time guard: ANTHROPIC_API_KEY is a
// billable credential, and an accidental import from a client component
// would put it in a browser bundle. Everything that talks to the model
// — the chat route, the story cron — goes through here.
//
// The key is read at REQUEST time, not at module load. Vercel stores
// variables marked "sensitive" unreadable, so a prebuilt CI build gets
// the literal string "[SENSITIVE]" back from `vercel pull`; a client
// constructed at import time would bake that in and every call would
// 401. This is the same rule MEDICAL_DOCS_ENCRYPTION_KEY follows.

export const AI_MODEL = "claude-opus-5";

/**
 * A cheaper model for small, low-stakes generations (currently: the
 * "why this may fit" note on a Vondsten find). Sonnet 5 shares Opus 5's
 * request surface — `output_config.effort`, json_schema structured
 * output, the same refusal `stop_reason` — so lib/ai/complete.ts needs
 * no model-specific branching. Haiku 4.5 was rejected for this: its
 * thinking/refusal semantics differ enough from the 5-family that using
 * it would fork complete()'s request shape.
 */
export const AI_MODEL_LIGHT = "claude-sonnet-5";

/**
 * The refusal-fallback opt-in. Without it a policy decline simply stops
 * the request; with it the API re-runs the same call on a fallback model
 * inside the same round trip. The scalar `fallbacks: "default"` form is
 * paired with exactly this beta string — the array form uses the
 * 2026-06-01 one, and mixing them is a 400.
 */
export const AI_BETAS = ["server-side-fallback-2026-07-01"] as const;

let cached: Anthropic | null = null;
let cachedKey: string | null = null;

/** Is the PRIMARY provider set up? Distinct from aiConfigured() below,
 *  which asks whether ANY provider is. lib/ai/complete.ts uses this to
 *  decide whether Anthropic is worth attempting at all. */
export function anthropicConfigured(): boolean {
  return !!process.env.ANTHROPIC_API_KEY;
}

/**
 * @throws when ANTHROPIC_API_KEY is unset. Callers turn that into a 503
 * (chat) or a refusal to run (cron) — never into a silent no-op. An AI
 * feature that quietly answers nothing is indistinguishable from one
 * that is broken, and this is the failure an operator needs named.
 */
export function getAnthropic(): Anthropic {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) {
    throw new Error("ANTHROPIC_API_KEY is not set");
  }
  // Re-create when the value changes (dev server picking up an edited
  // .env.local) but not on every call — the client holds a keep-alive
  // agent worth reusing.
  if (!cached || cachedKey !== key) {
    cached = new Anthropic({ apiKey: key });
    cachedKey = key;
  }
  return cached;
}

/**
 * Cheap probe for the cron's env preflight — no client construction.
 *
 * "Can this installation do AI at all", not "is Anthropic set up".
 * OpenAI counts: lib/ai/complete.ts will run on it alone when
 * ANTHROPIC_API_KEY is absent, so an installation configured with only a
 * backup key is a working installation, and answering 503
 * "not_configured" at it would be a lie.
 */
export function aiConfigured(): boolean {
  return !!process.env.ANTHROPIC_API_KEY || !!process.env.OPENAI_API_KEY;
}
