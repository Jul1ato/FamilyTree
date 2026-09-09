import "server-only";
import { serviceSupabase } from "@/lib/supabase/service";
import logger from "@/lib/logger";
// Best effort latency optimization. The durable outbox and scheduled worker
// recover failures; notification delivery must never invalidate a committed edit.
export async function deliverCollaboration(treeId: string) {
  try {
    const { error } = await serviceSupabase().rpc("collaboration_deliver", {
      p_limit: 100,
      p_tree: treeId,
    });
    if (error)
      logger.warn(
        { treeId, code: error.code },
        "collaboration delivery deferred",
      );
  } catch {
    logger.warn({ treeId }, "collaboration delivery deferred");
  }
}
