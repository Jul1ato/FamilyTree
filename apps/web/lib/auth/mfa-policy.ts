// Rules about how many factors an account may hold and when removing one
// is a downgrade rather than a swap. Pure functions, no Supabase import:
// they are shared by the server actions and the account UI, and they are
// the part worth unit-testing.

export type MfaFactorLike = {
  id: string;
  status: "verified" | "unverified";
};

/**
 * Supabase's own ceiling is 10 factors per user. Five is plenty for the
 * shape of this app (a key, a backup key, a phone authenticator, a laptop
 * platform authenticator) and keeps the account page readable — while
 * still leaving headroom, so "add a backup" is never refused.
 */
export const MAX_VERIFIED_FACTORS = 5;

/** Unverified drafts don't count: they protect nothing. */
export function countVerifiedFactors(factors: readonly MfaFactorLike[]): number {
  return factors.filter((f) => f.status === "verified").length;
}

export function canEnrollAnotherFactor(
  factors: readonly MfaFactorLike[]
): boolean {
  return countVerifiedFactors(factors) < MAX_VERIFIED_FACTORS;
}

/**
 * True when removing this factor turns 2FA off entirely. The UI demands
 * an explicit confirmation in that case, and the server refuses without
 * it — losing your only factor by accident is how people end up locked
 * out of the medical documents.
 */
export function isLastVerifiedFactor(
  factors: readonly MfaFactorLike[],
  factorId: string
): boolean {
  const verified = factors.filter((f) => f.status === "verified");
  return verified.length === 1 && verified[0]?.id === factorId;
}

/**
 * One verified factor is a single point of failure: lose the phone and
 * the account needs manual recovery (docs/runbooks/mfa-recovery.md). The
 * account page nudges toward a second one — never blocks on it.
 */
export function shouldNudgeForBackupFactor(
  factors: readonly MfaFactorLike[]
): boolean {
  return countVerifiedFactors(factors) === 1;
}

// ─── Friendly names ──────────────────────────────────────────────────
//
// A key's name is stored verbatim by GoTrue, listed on the account page,
// and — because register() hands back tokens rather than a factor id —
// it is also how the server finds the factor the browser just enrolled.
// So it has to be printable, bounded, and unique within the account.

const MAX_FRIENDLY_NAME = 60;

export function cleanFriendlyName(raw: string, fallback: string): string {
  const cleaned = raw
    .replace(/[\x00-\x1F\x7F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_FRIENDLY_NAME)
    .trim();
  return cleaned || fallback;
}

/**
 * `base`, or `base (2)`, `base (3)`… — the first form nothing else on the
 * account is using. GoTrue rejects a duplicate friendly name outright, so
 * without this "YubiKey" would simply fail the second time.
 */
export function uniqueFriendlyName(
  base: string,
  taken: Iterable<string | null>
): string {
  const used = new Set(
    [...taken].filter((n): n is string => typeof n === "string")
  );
  if (!used.has(base)) return base;
  for (let n = 2; n < 100; n++) {
    const candidate = `${base} (${n})`;
    if (!used.has(candidate)) return candidate;
  }
  // 99 keys called the same thing is not a real account; fall back to
  // something that cannot collide rather than looping forever.
  return `${base} (${used.size + 1})`;
}
