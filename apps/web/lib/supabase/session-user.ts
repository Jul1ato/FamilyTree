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
