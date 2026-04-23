import type { SupabaseClient } from "@supabase/supabase-js";

// Route handlers for /api/trees/*/payload and /api/persons/* are excluded
// from middleware.updateSession() (see middleware.ts) to skip the
// ~50-100ms auth.getUser() round-trip on every call. That's safe for
// fresh tokens — the preceding page navigation refreshes them. But if
// the page stays open > 1h, the access token expires and the next API
// call would 401.
//
// This helper closes that gap cheaply: it reads the session from cookies
// (no network) and only triggers a refresh when the token is near
// expiry. Normal case: <5ms. Expired case: one refresh round-trip.
// getUser() forces the @supabase/ssr adapter to validate + refresh,
// writing new cookies via the setAll callback — cookies the downstream
// RPC call then sees on its next getAll() read.
export async function ensureFreshSession(db: SupabaseClient): Promise<void> {
  const {
    data: { session },
  } = await db.auth.getSession();
  if (!session) return;
  const now = Math.floor(Date.now() / 1000);
  // 60s buffer so the token stays valid through the downstream call.
  if ((session.expires_at ?? 0) - now < 60) {
    await db.auth.getUser();
  }
}
