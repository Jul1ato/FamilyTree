import "server-only";
import OpenAI from "openai";

// The backup client. Mirrors client.ts exactly — request-time key read,
// memoized until the value changes — for the same reason: Vercel returns
// the literal string "[SENSITIVE]" for a variable marked sensitive at
// build time, and a client built at import time would bake that in.
//
// Anthropic stays primary and required (aiConfigured() in client.ts is
// unchanged). This is consulted only when an Anthropic call fails for an
// AVAILABILITY reason — see lib/ai/complete.ts. An unset OPENAI_API_KEY
// simply means the fallback is unavailable; nothing here is load-bearing
// on its own.

export const OPENAI_DEFAULT_MODEL = "gpt-5.1";

export function openaiModel(): string {
  return process.env.OPENAI_MODEL || OPENAI_DEFAULT_MODEL;
}

let cached: OpenAI | null = null;
let cachedKey: string | null = null;

/** @throws when OPENAI_API_KEY is unset. */
export function getOpenAI(): OpenAI {
  const key = process.env.OPENAI_API_KEY;
  if (!key) {
    throw new Error("OPENAI_API_KEY is not set");
  }
  if (!cached || cachedKey !== key) {
    cached = new OpenAI({ apiKey: key });
    cachedKey = key;
  }
  return cached;
}

/** Cheap probe — no client construction. */
export function openaiConfigured(): boolean {
  return !!process.env.OPENAI_API_KEY;
}
