import { createHash } from "node:crypto";
import { isRecordsConflict } from "@/lib/records/conflict";
import {
  ApprovalInput,
  approvalPayload,
} from "@/lib/records/research/approval";
import {
  researchAccess,
  readBody,
  ResearchError,
  errorResponse,
  readInvestigation,
} from "@/lib/records/research/access";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ treeId: string }> },
) {
  try {
    const { treeId } = await params;
    const { db } = await researchAccess(treeId);
    const parsed = ApprovalInput.safeParse(await readBody(req));
    if (!parsed.success)
      throw new ResearchError("invalid_approval_or_missing_citation");
    let input;
    try {
      input = approvalPayload(parsed.data);
    } catch (error) {
      throw new ResearchError((error as Error).message);
    }
    // Rechecked under the draft row lock inside the same transaction as tree writes.
    const transactionInput = parsed.data.draftId
      ? {
          ...input,
          draftId: parsed.data.draftId,
          draftPlan: parsed.data.plan,
          draftSelections: parsed.data.selections,
        }
      : input;
    const digest = createHash("sha256")
      .update(JSON.stringify(input))
      .digest("hex");
    const key = parsed.data.draftId || digest;
    if (parsed.data.draftId) {
      const { data: draft } = await db
        .from("research_review_drafts")
        .select("*")
        .eq("id", parsed.data.draftId)
        .maybeSingle();
      if (!draft || draft.status === "stale")
        throw new ResearchError("stale_review", 409);
      await readInvestigation(db, treeId, draft.investigation_id);
      // A saved draft's proposed fields must still be the reviewed version.
      if (
        JSON.stringify(ApprovalInput.shape.plan.parse(draft.plan)) !==
        JSON.stringify(parsed.data.plan)
      )
        throw new ResearchError("stale_review", 409);
    }
    const { data, error } = await db.rpc("records_commit", {
      p_tree: treeId,
      p_key: key,
      p_input: transactionInput,
    });
    if (error)
      throw new ResearchError(
        isRecordsConflict(error)
          ? "stale_review"
          : error.code === "42501"
            ? "forbidden"
            : "approval_failed",
        isRecordsConflict(error) ? 409 : 400,
      );
    return Response.json({ ok: true, summary: data });
  } catch (error) {
    return errorResponse(error);
  }
}
