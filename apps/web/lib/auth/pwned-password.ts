import "server-only";

// Leaked-password check against HaveIBeenPwned's Pwned Passwords range API.
//
// Supabase offers this natively, but only on Pro plans and up. This is the
// same protection implemented app-side, and it is free.
//
// The password itself never leaves this server. HIBP uses k-anonymity: we
// SHA-1 the password, send only the FIRST FIVE hex characters of the hash,
// and get back every suffix sharing that prefix (~500-1000 entries). We
// match locally. HIBP therefore learns a prefix shared by hundreds of
// thousands of passwords and nothing else — it cannot identify which
// password, which user, or even which site the check came from.
//
// Fails OPEN: if HIBP is slow or down, signup/password-change proceeds.
// A third-party outage must not stop people using their own accounts.

const HIBP_RANGE_URL = "https://api.pwnedpasswords.com/range";
const TIMEOUT_MS = 2500;

async function sha1Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-1", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
}

export interface PwnedResult {
  /** True only when HIBP positively confirmed a breach hit. */
  pwned: boolean;
  /** How many breach corpora contained it (0 when not found or unchecked). */
  count: number;
  /** True when the lookup could not be completed — treated as "allow". */
  unchecked: boolean;
}

export async function checkPwnedPassword(password: string): Promise<PwnedResult> {
  if (!password) return { pwned: false, count: 0, unchecked: true };

  try {
    const hash = await sha1Hex(password);
    const prefix = hash.slice(0, 5);
    const suffix = hash.slice(5);

    const res = await fetch(`${HIBP_RANGE_URL}/${prefix}`, {
      // Ask HIBP to pad the response with decoys so even the response
      // size leaks nothing about how many real matches there were.
      headers: { "Add-Padding": "true", "User-Agent": "familytree-security-check" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
    if (!res.ok) return { pwned: false, count: 0, unchecked: true };

    const body = await res.text();
    for (const line of body.split("\n")) {
      const [candidate, countRaw] = line.trim().split(":");
      if (candidate === suffix) {
        const count = Number(countRaw ?? 0);
        // Padding entries are returned with a count of 0.
        if (count > 0) return { pwned: true, count, unchecked: false };
      }
    }
    return { pwned: false, count: 0, unchecked: false };
  } catch {
    return { pwned: false, count: 0, unchecked: true };
  }
}

/**
 * @returns an error message when the password should be rejected, else null.
 * Wraps checkPwnedPassword so call sites read as a simple guard.
 */
export async function rejectIfPwned(password: string): Promise<string | null> {
  const { pwned, count } = await checkPwnedPassword(password);
  if (!pwned) return null;
  return `This password has appeared in ${count.toLocaleString("en-US")} known data breaches. Please choose a different one.`;
}
