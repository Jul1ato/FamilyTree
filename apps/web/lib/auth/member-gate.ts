import "server-only";
import { unstable_cache } from "next/cache";
import { serviceSupabase } from "@/lib/supabase/service";

/**
 * Structural gate for service-role (RLS-bypassing) reads: verifies the
 * user is a member of the tree before the privileged query runs, so the
 * helpers can't leak tree data even if a caller forgets its own check.
 *
 * One indexed memberships lookup, cached briefly under the existing
 * `members:{treeId}` tag — member removal / leave / accept already
 * revalidate that tag, so revocation invalidates this gate immediately;
 * the 30s TTL only bounds staleness if a mutation path misses the tag.
 */
export async function isTreeMember(
  treeId: string,
  userId: string
): Promise<boolean> {
  if (!treeId || !userId) return false;
  return unstable_cache(
    async () => {
      const sv = serviceSupabase();
      const { data } = await sv
        .from("memberships")
        .select("user_id")
        .eq("tree_id", treeId)
        .eq("user_id", userId)
        .maybeSingle();
      return !!data;
    },
    [`member-gate:${treeId}:${userId}`],
    { revalidate: 30, tags: [`members:${treeId}`] }
  )();
}
