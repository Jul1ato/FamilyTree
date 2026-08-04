import "server-only";
import { createClient } from "@supabase/supabase-js";

// "Does this person know the current password?" — asked without touching
// the session they are already holding.
//
// The obvious way to ask, `db.auth.signInWithPassword()` on the request's
// own Supabase client, has a bug hiding in it: a successful sign-in
// REPLACES the session cookies with a freshly minted one, and a fresh
// password sign-in is AAL1. So confirming your identity before a
// sensitive change silently stripped the AAL2 the same change was
// supposed to be protected by — the check weakened the session it was
// guarding. (The old comment claiming a "harmless re-issue" was wrong.)
//
// A throwaway client with persistSession off never reaches the cookie
// store. It does still mint a real session at GoTrue's end, though —
// persistSession only governs where the tokens are stored locally — so
// the check signs that session out again rather than leaving one
// un-revoked refresh token behind per password confirmation. `local`
// scope revokes only this throwaway session, never the user's real ones.
//
// Throttling: Supabase's own per-IP sign-in limits apply, and both
// callers (change-password, change-email) sit behind the 2FA step-up for
// accounts that have a factor. Accounts with no factor reach it with only
// those platform limits in front — the same position they were in before,
// but worth knowing.

export async function verifyPasswordWithoutSession(
  email: string,
  password: string
): Promise<boolean> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) {
    // Fail closed: without a client we cannot prove the password, and
    // "couldn't check" must never read as "checked out fine".
    return false;
  }

  const probe = createClient(url, anon, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });

  const { error } = await probe.auth.signInWithPassword({ email, password });
  if (!error) {
    // Best effort: a leftover session is untidy, not dangerous, and must
    // never turn a correct password into a rejected one.
    await probe.auth.signOut({ scope: "local" }).catch(() => {});
  }
  return !error;
}
