import "server-only";
import type { User } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureFreshSession } from "@/lib/supabase/ensure-session";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Cookie session + cheap freshness check. Prefer this over auth.getUser()
 * in Server Actions on hot paths — getUser always hits the Auth network
 * (~50–150ms) even when the JWT is still valid.
 */
export async function getSessionUser(): Promise<{
  db: Awaited<ReturnType<typeof createSupabaseServerClient>>;
  user: User | null;
}> {
  const db = await createSupabaseServerClient();
  await ensureFreshSession(db as unknown as SupabaseClient);
  const {
    data: { session },
  } = await db.auth.getSession();
  return { db, user: session?.user ?? null };
}

/**
 * Server-verified identity via auth.getUser() — the JWT is validated
 * against Supabase Auth, not just decoded from the cookie.
 *
 * Required before any service-role (RLS-bypassing) mutation: a
 * getSession()-only check would trust a cookie the server never
 * revalidated. Keep getSessionUser() for hot paths whose queries run
 * under the user's own session — RLS re-validates the JWT there.
 */
export async function requireVerifiedUser(): Promise<{
  db: Awaited<ReturnType<typeof createSupabaseServerClient>>;
  user: User | null;
}> {
  const db = await createSupabaseServerClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  return { db, user: user ?? null };
}
