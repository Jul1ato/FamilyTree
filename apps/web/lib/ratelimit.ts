import "server-only";
import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";

// This module is imported from edge-runtime API routes (payload, persons),
// so it must stay edge-safe: no pino (Node-only) — console.warn is the
// lowest common denominator that works in both runtimes.

// Constructing the client must never throw: this module is imported at the
// top of API routes, so an exception here happens during `next build`'s
// page-data collection and fails the whole deployment. That is exactly
// what a misconfigured value did once — Vercel stores env vars marked
// "sensitive" unreadable, so `vercel pull` handed the build the literal
// string "[SENSITIVE]" as the URL and @upstash/redis threw on it.
//
// A rate limiter is a safety net, not a dependency. If it cannot be built,
// log loudly and run without it rather than taking the app down.
function createRedis(): Redis | null {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;

  if (!url || !token) {
    console.warn(
      "[ratelimit] UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN not set — rate limiting is disabled (failing open)."
    );
    return null;
  }
  if (!url.startsWith("https://")) {
    console.warn(
      `[ratelimit] UPSTASH_REDIS_REST_URL is not an https URL (got ${JSON.stringify(
        url.slice(0, 24)
      )}…) — rate limiting is disabled (failing open). On Vercel, check the variable is NOT marked "sensitive": prebuilt CI builds read env values back via \`vercel pull\`, and sensitive ones come back as "[SENSITIVE]".`
    );
    return null;
  }

  try {
    return new Redis({ url, token });
  } catch (err) {
    console.warn(
      "[ratelimit] could not construct the Upstash client — rate limiting is disabled (failing open).",
      err
    );
    return null;
  }
}

const redis = createRedis();

/**
 * The raw client, for the handful of callers that need a counter rather
 * than a limiter — lib/ai/spend-guard.ts, which has to fail CLOSED and so
 * cannot use anything on this page.
 *
 * Exported rather than re-constructed there so there is exactly one
 * Upstash client, one set of "is it even configured" warnings, and one
 * place where a bad env var is diagnosed.
 *
 * @returns null when Redis is unconfigured or unconstructable.
 */
export function getRedis(): Redis | null {
  return redis;
}

/**
 * Every limiter fails open (allows the request) if Redis is unreachable or
 * unconfigured — a limiter outage must never take the app down.
 *
 * `units` lets one request consume more than one slot, which is how the
 * character budgets work: a 900-character line of speech spends 900 of a
 * daily 20 000, not one of a daily 20 000. Defaults to 1, so every
 * existing call site keeps its meaning. Consumption is checked before the
 * increment, so a budget can overshoot by at most one request's units —
 * acceptable for a spend guard measured in thousands.
 */
function makeLimiter(prefix: string, limit: number, windowSeconds: number) {
  let limiter: Ratelimit | null = null;
  if (redis) {
    try {
      limiter = new Ratelimit({
        redis,
        limiter: Ratelimit.slidingWindow(limit, `${windowSeconds} s`),
        prefix: `ratelimit:${prefix}`,
      });
    } catch (err) {
      // Same reasoning as createRedis(): never fail the build/import.
      console.warn(`[ratelimit] could not build the ${prefix} limiter`, err);
    }
  }

  return {
    limit: async (key: string, units = 1): Promise<{ success: boolean }> => {
      if (!limiter) return { success: true };
      try {
        const { success } = await limiter.limit(key, { rate: units });
        return { success };
      } catch (err) {
        console.warn(`[ratelimit] ${prefix} unreachable; failing open`, err);
        return { success: true };
      }
    },
  };
}

// Sign-in brute-force guard.
export const loginRateLimit = makeLimiter("login", 10, 60);

/** Forgot / reset email — looser than sign-in; Supabase still enforces its own per-user cooldown. */
export const forgotPasswordRateLimit = makeLimiter("forgot", 15, 5 * 60);

export const inviteRateLimit = makeLimiter("invite", 10, 60 * 60);
export const importRateLimit = makeLimiter("import", 3, 60 * 60);
export const accessRequestRateLimit = makeLimiter("access-req", 3, 60 * 60);

// Tighter global bucket for requests where the client IP couldn't be
// determined, so unknown-IP traffic can't hide inside a shared "unknown" key.
export const unknownIpRateLimit = makeLimiter("unknown-ip", 20, 60);

/**
 * Apply a per-IP limiter, routing requests with no resolvable IP into the
 * shared, much tighter unknownIpRateLimit bucket instead of the caller's
 * own limiter (which would otherwise let all "unknown" traffic share one
 * normal-sized bucket).
 */
export async function limitByIp(
  limiter: { limit: (key: string) => Promise<{ success: boolean }> },
  ip: string | null
): Promise<{ success: boolean }> {
  if (!ip) return unknownIpRateLimit.limit("unknown");
  return limiter.limit(ip);
}

// Signup + resend-verification abuse guards (per IP and per email).
export const signUpRateLimit = makeLimiter("signup-ip", 5, 60 * 60);
export const signUpEmailRateLimit = makeLimiter("signup-email", 3, 60 * 60);
export const resendVerificationRateLimit = makeLimiter("resend-ip", 5, 60 * 60);
export const resendVerificationEmailRateLimit = makeLimiter(
  "resend-email",
  3,
  60 * 60
);

// Unauthenticated service-role invite lookups — per-IP plus a global
// circuit breaker so a hammered link can't drive unbounded DB load.
export const invitePeekRateLimit = makeLimiter("invite-peek", 10, 60);
export const invitePeekGlobalRateLimit = makeLimiter(
  "invite-peek-global",
  300,
  60
);

// Per-user limits for custom API routes.
export const treePayloadRateLimit = makeLimiter("api-tree-payload", 120, 60);
// History's actor list + header stats — fetched once per page mount by
// the client (see lib/changes), not per filter navigation, so this never
// needs to be as generous as the search limiter above.
export const changeActorsRateLimit = makeLimiter("api-change-actors", 60, 60);
// A member profile's contribution grid — one fetch per profile view,
// once the browser's timezone is known. Same budget and same reasoning
// as the actor list above.
export const memberActivityRateLimit = makeLimiter("api-member-activity", 60, 60);
export const personReadRateLimit = makeLimiter("api-person-read", 240, 60);
export const personUpdateRateLimit = makeLimiter("api-person-update", 60, 60);
export const profileLocaleRateLimit = makeLimiter("api-profile-locale", 10, 60);
export const profileDigestRateLimit = makeLimiter("api-profile-digest", 10, 60);
export const profileStoryRateLimit = makeLimiter("api-profile-story", 10, 60);
// Cross-tree search. Generous because it is type-ahead: the client
// debounces, but a fast typist on a slow link can still put six or seven
// requests in flight in a few seconds, and a limit that clips normal
// typing reads as a broken search box rather than as a limit.
export const searchRateLimit = makeLimiter("api-search", 90, 60);

// "Ask AI" chat. Two buckets, because the two ways this hurts are
// different. The per-minute one stops a stuck client (or a bored family
// member holding Enter) from firing a dozen tool-running Opus turns at
// once. The daily one is the money guard: a chat turn costs real cents,
// the app has no per-user billing, and one account should not be able to
// spend a month's budget in an afternoon. Both are per user id — a
// signed-in route has no reason to fall back to IP.
export const aiChatRateLimit = makeLimiter("api-ai-chat", 10, 60);
export const aiChatDailyRateLimit = makeLimiter("api-ai-chat-day", 150, 86_400);

// Weerzien. Same two-bucket shape as the chat above and for the same two
// reasons, with different numbers because the turn is a different animal:
// no tool loop, effort "low", a shorter answer — cheaper per turn, but
// people talk to an ancestor for far longer than they interrogate an
// assistant. 8/min is a fraction under chat's 10 (nothing legitimate
// types faster than that); 100/day is a whole evening of conversation and
// is the number the plan's cost ceiling is built on.
export const reunionChatRateLimit = makeLimiter("reunion-chat", 8, 60);
export const reunionChatDailyRateLimit = makeLimiter("reunion-chat-day", 100, 86_400);

// Premium voice. The per-minute bucket is a stuck-client guard; the daily
// one is measured in CHARACTERS rather than requests, because that is
// what ElevenLabs bills — one 900-character reply and one 40-character
// reply are not the same purchase. Spent via limit(userId, text.length).
export const reunionTtsRateLimit = makeLimiter("reunion-tts", 12, 60);
export const reunionTtsCharsDailyLimit = makeLimiter("reunion-tts-chars", 20_000, 86_400);

// Starting a D-ID stream. Four in ten minutes: a session that drops and
// is retried twice is normal, a loop that opens one a second is not.
// The per-tree minute budget is NOT here — it is a raw Redis counter in
// spend-guard.ts, because a fail-open limiter guarding a per-minute
// provider bill is not a guard at all.
export const reunionStreamSessionRateLimit = makeLimiter("reunion-stream", 4, 10 * 60);

// Generating a 3D head. The per-minute bucket is a double-click guard —
// the route also answers 409 while a job is in flight, so three a minute
// is already more than a person can legitimately start. The daily bucket
// is the GPU-money guard and is keyed by TREE, colorize-style: a head
// costs ~$0.05–0.12 of T4 time, so 20 a day caps the archive's worst
// case near two dollars — and Modal's own workspace spend limit sits
// behind this as the second wall.
export const model3dGenerateRateLimit = makeLimiter("model3d-gen", 3, 60);
export const model3dGenerateDailyRateLimit = makeLimiter("model3d-gen-day", 20, 86_400);

// Colorizing a photo. Generous on both sides because the result is
// cached on the row forever: the second request for the same photo never
// reaches the provider, so the realistic worst case is a family working
// through a genuinely large gallery once. The daily bucket is keyed by
// TREE, not by user — the spend belongs to the archive, and four members
// colorizing the same album should share one budget, not have four.
export const colorizeRateLimit = makeLimiter("colorize", 6, 60);
export const colorizeDailyRateLimit = makeLimiter("colorize-day", 60, 86_400);

// Record scans and the two AI record features. Three separate costs, so
// three separate buckets.
//
// The upload is hourly and generous-ish: a family sitting down with a
// folder of certificates does ten in a session, and each one is a 4 MB
// write into a private bucket.
//
// Extraction is one Opus vision call — cents, not fractions of a cent —
// and enrichment is a tool-running loop that can spend several times
// that. Both get a per-minute bucket (a stuck client, a double-click) and
// a daily one (the money guard). The daily numbers are the ceiling the
// plan's cost estimate is built on: 40 extracts + 20 enriches is the
// worst a single account can spend in a day.
export const recordScanUploadRateLimit = makeLimiter("record-scan-upload", 10, 60 * 60);
export const aiExtractRateLimit = makeLimiter("api-ai-extract", 5, 60);
export const aiExtractDailyRateLimit = makeLimiter("api-ai-extract-day", 40, 86_400);
export const aiEnrichRateLimit = makeLimiter("api-ai-enrich", 3, 60);
export const aiEnrichDailyRateLimit = makeLimiter("api-ai-enrich-day", 20, 86_400);

// Resolving a Vondsten hint: one show.json hydrate, no model call. Wider
// than enrich's budget — no Opus cost to guard against — but still
// bounded, since it's an authenticated write path.
export const hintResolveRateLimit = makeLimiter("api-hint-resolve", 10, 60);

// Explaining Vondsten finds ("why this may fit"). One request is up to
// eight small model calls (one per person-group — see the explain
// route), each on the cheaper light model, so the numbers sit well
// below the extract/enrich budgets above.
//
// The per-minute number is burst headroom, not a spend cap: opening a
// large inbox costs a couple of requests, and a reviewer who opens two
// views in a minute used to trip this — which abandoned the rest of
// their explanations and regenerated them on the next visit, spending
// MORE than letting the burst through. The daily limiter below is the
// one that actually bounds the money, and it is unchanged.
export const hintExplainRateLimit = makeLimiter("api-hint-explain", 15, 60);
export const hintExplainDailyRateLimit = makeLimiter("api-hint-explain-day", 120, 86_400);

// Undo from the change feed. Half the person-update budget: every revert
// is a full person write plus two log reads, and there is no legitimate
// reason to undo more than a handful of edits a minute by hand.
export const changeRevertRateLimit = makeLimiter("api-change-revert", 30, 60);

// Whole-tree GEDCOM export. Lives here rather than beside the route
// because makeLimiter is module-private, and exporting it would invite
// limiters defined five files apart with no way to see them together.
//
// Ten an hour: one export produces the app's most complete extract of a
// family's data, costs a full read of every table in the tree plus a
// gzip, and there is no legitimate reason to want a dozen of them in an
// afternoon. Tighter than the photo limits on purpose — this is the
// bucket where abuse means data leaving, not disk filling.
export const exportRateLimit = makeLimiter("tree-export", 10, 60 * 60);

// Gallery uploads. Generous enough to add a batch of photos to one
// person in a sitting, tight enough that a scripted loop can't fill the
// bucket — every allowed request costs a 5 MB write.
export const photoUploadRateLimit = makeLimiter("photo-upload", 20, 60);

// Medical document attachments. Tighter than photos on both sides: every
// upload costs an encrypt + a 4 MB write, and every open costs a
// service-role download + a decrypt, so a scripted loop against the
// download proxy is the one that actually hurts.
export const medicalDocUploadRateLimit = makeLimiter("meddoc-upload", 10, 60);
export const medicalDocOpenRateLimit = makeLimiter("meddoc-open", 30, 60);

// Session-less branch-share payload. Per IP (there is no user id) — a
// visitor's whole viewing session is a handful of loads, and the code
// itself is the only credential, so this exists to slow a scripted
// sweep of share codes rather than to police a normal visit.
export const sharePayloadRateLimit = makeLimiter("share-payload", 30, 60);

// Session-less branch-share person details (notes). Same per-IP shape as
// the payload limiter and roughly the same cost class — one request is
// one RPC-free select — so it gets the same order-of-magnitude bucket.
export const sharePersonRateLimit = makeLimiter("share-person", 60, 60);

// Password-gated share links. Per IP, tight enough that guessing a
// short password against a known code isn't practical, generous enough
// that someone who fat-fingers it twice isn't locked out.
export const shareUnlockRateLimit = makeLimiter("share-unlock", 10, 60);

// Emailing a minted share/invite link. Separate from inviteRateLimit
// (which guards minting): a manager can mint several links in a sitting
// without wanting to email all of them, and an outbound send is a
// distinct cost (a Resend call, a recipient's inbox) from a database
// insert. Keyed by userId — only signed-in managers reach this path.
export const shareEmailRateLimit = makeLimiter("share-email", 10, 60 * 60);

// Two-factor. Verification is the brute-forceable one — a 6-digit TOTP
// code is a million guesses — so it gets a tight per-minute bucket.
//
// Enrolment is hourly but deliberately not stingy: every "Add security
// key" click spends one, and a WebAuthn ceremony is easy to fumble
// (wrong finger on Touch ID, key not seated, browser prompt dismissed).
// The real ceiling on factors is MAX_VERIFIED_FACTORS, not this; running
// out here would just mean a locked-out user cannot enrol a replacement.
//
// Unenroll stays tight: it is the one an attacker holding a session would
// grind, and nobody legitimately removes six factors in an hour.
export const mfaVerifyRateLimit = makeLimiter("mfa-verify", 10, 60);
export const mfaEnrollRateLimit = makeLimiter("mfa-enroll", 12, 60 * 60);
export const mfaUnenrollRateLimit = makeLimiter("mfa-unenroll", 6, 60 * 60);

const dedupeFallback = new Map<string, number>();

/**
 * Collapse double-submits into one Supabase recover call.
 * If the same email was sent within the window, skip calling Auth again
 * and treat the request as already successful.
 */
export const forgotPasswordDedupe = {
  /** @returns true if we should SKIP sending (already sent recently) */
  shouldSkip: async (email: string): Promise<boolean> => {
    const key = `forgot-mail:${email.trim().toLowerCase()}`;
    if (!redis) {
      const resetAt = dedupeFallback.get(key);
      return !!resetAt && Date.now() <= resetAt;
    }
    try {
      return (await redis.exists(key)) === 1;
    } catch (err) {
      console.warn("[ratelimit] dedupe check unreachable; failing open", err);
      return false;
    }
  },
  markSent: async (email: string): Promise<void> => {
    const key = `forgot-mail:${email.trim().toLowerCase()}`;
    dedupeFallback.set(key, Date.now() + 45_000);
    if (!redis) return;
    try {
      await redis.set(key, "1", { ex: 45 });
    } catch (err) {
      console.warn("[ratelimit] dedupe mark unreachable", err);
    }
  },
  clear: async (email: string): Promise<void> => {
    const key = `forgot-mail:${email.trim().toLowerCase()}`;
    dedupeFallback.delete(key);
    if (!redis) return;
    try {
      await redis.del(key);
    } catch (err) {
      console.warn("[ratelimit] dedupe clear unreachable", err);
    }
  },
};

export const collaborationReadRateLimit = makeLimiter("collaboration-read", 180, 60);
export const collaborationWriteRateLimit = makeLimiter("collaboration-write", 40, 60);

/** Automatic display translations, bounded separately from interactive AI. */
export const contentTranslationRateLimit = makeLimiter("api-content-translation", 20, 60);
export const contentTranslationDailyRateLimit = makeLimiter("api-content-translation-day", 200, 86_400);
