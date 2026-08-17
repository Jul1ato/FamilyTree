import "server-only";
import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase/server";

// The tree layout and the Records page both need this same tree's role
// for this same user on every navigation into Records — deliberately
// uncached across requests (see layout.tsx: a revoked user must never
// keep seeing stale role UI), but wastefully re-queried twice within the
// SAME request. React's cache() dedupes exactly that: one call per
// render pass, gone the moment the response is sent, no cross-request
// staleness risk at all.
export const getMembershipRole = cache(async function getMembershipRole(
  treeId: string,
  userId: string
): Promise<string | undefined> {
  const db = (await createSupabaseServerClient()) as unknown as SupabaseClient;
  const { data } = await db
    .from("memberships")
    .select("role")
    .eq("tree_id", treeId)
    .eq("user_id", userId)
    .maybeSingle();
  return (data as { role?: string } | null)?.role;
});
