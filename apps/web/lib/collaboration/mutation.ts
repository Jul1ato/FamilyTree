import "server-only";
import { deliverCollaboration } from "./delivery";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ExplanationSchema, type Explanation } from "./types";
export async function explainedMutation(
  db: SupabaseClient,
  treeId: string,
  kind: string,
  payload: Record<string, unknown>,
  explanation: Explanation,
) {
  const parsed = ExplanationSchema.safeParse(explanation);
  if (!parsed.success)
    return {
      data: null,
      error: { message: "Invalid explanation", code: "22023" },
      count: 0,
      discussionId: undefined,
    };
  const { data, error } = await db.rpc("collaboration_mutate", {
    p_tree: treeId,
    p_operation: parsed.data.operationId,
    p_kind: kind,
    p_payload: payload,
    p_explanation: { body: parsed.data.body, sourceUrl: parsed.data.sourceUrl },
  });
  if (!error) await deliverCollaboration(treeId);
  const value = data as {
    rows: {
      id: string;
      updated_at?: string;
      name?: string;
      first_name?: string;
      surname?: string;
      gender?: string;
    }[];
    discussionId: string | null;
  } | null;
  return {
    data: value?.rows ?? null,
    error,
    count: value?.rows?.length ?? 0,
    discussionId: value?.discussionId ?? undefined,
  };
}
