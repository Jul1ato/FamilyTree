import { revalidateTag } from "next/cache";
import { z } from "zod";
import {
  researchAccess,
  readInvestigation,
  readBody,
  ResearchError,
  errorResponse,
} from "@/lib/records/research/access";
import { researchEnabled, queueConfigured } from "@/lib/records/research/runtime";
import {
  branchesEnabled,
  prepareBranch,
  saveBranch,
} from "@/lib/records/branches/service";
import {
  BranchSelections,
  type BranchRow,
} from "@/lib/records/branches/contracts";
import { personUpdateRateLimit, treePayloadRateLimit } from "@/lib/ratelimit";
export async function GET(
  req: Request,
  { params }: { params: Promise<{ treeId: string }> },
) {
  try {
    const includeSettings = new URL(req.url).searchParams.get("includeSettings") === "1";
    const { treeId } = await params,
      { db, user } = await researchAccess(treeId);
    if (!researchEnabled() || !branchesEnabled())
      return Response.json({ ok: true, enabled: false, branches: [], ...(includeSettings ? {settings:{available:false}} : {}) });
    if (!(await treePayloadRateLimit.limit(`branches:${user.id}`)).success)
      throw new ResearchError("rate_limited", 429);
    let query = db
      .from("branch_proposals")
      .select("id,investigation_id,version,status,proposal,selections,result")
      .eq("tree_id", treeId)
      .order("updated_at", { ascending: false })
      .limit(30);
    const id = new URL(req.url).searchParams.get("investigation");
    if (id) {
      await readInvestigation(db, treeId, id);
      query = query.eq("investigation_id", id);
    }
    const [{ data, error }, settings] = await Promise.all([
      query,
      includeSettings ? db.from("branch_discovery_settings").select("enabled").eq("tree_id", treeId).maybeSingle() : null,
    ]);
    if (error) throw new ResearchError("branch_unavailable", 503);
    if (settings?.error) throw new ResearchError("settings_unavailable", 503);
    return Response.json({ ok: true, enabled: true, branches: data,
      ...(includeSettings ? {settings:{available:true,enabled:settings?.data?.enabled ?? false,queueConfigured:queueConfigured()}} : {}),
    });
  } catch (e) {
    return errorResponse(e);
  }
}
const Command = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("prepare"),
    investigationId: z.string().uuid(),
    split: z.array(z.string().max(150)).max(80).default([]),
    merge: z.array(z.string().max(150)).max(2).default([]),
  }),
  z.object({
    action: z.literal("save"),
    id: z.string().uuid(),
    version: z.number().int().positive(),
    selections: BranchSelections,
  }),
  z.object({
    action: z.literal("approve"),
    id: z.string().uuid(),
    version: z.number().int().positive(),
  }),
  z.object({
    action: z.literal("undo"),
    id: z.string().uuid(),
    commit: z.boolean().default(false),
    preserve: z.boolean().default(false),
  }),
  z.object({
    action: z.literal("defer"),
    id: z.string().uuid(),
    version: z.number().int().positive(),
  }),
]);
export async function POST(
  req: Request,
  { params }: { params: Promise<{ treeId: string }> },
) {
  try {
    const { treeId } = await params,
      { db, user } = await researchAccess(treeId);
    if (!researchEnabled() || !branchesEnabled())
      throw new ResearchError("branch_disabled", 503);
    if (!(await personUpdateRateLimit.limit(`branches:${user.id}`)).success)
      throw new ResearchError("rate_limited", 429);
    const parsed = Command.safeParse(await readBody(req));
    if (!parsed.success) throw new ResearchError("invalid_request");
    const c = parsed.data;
    if (c.action === "prepare")
      return Response.json({
        ok: true,
        branch: await prepareBranch(
          await readInvestigation(db, treeId, c.investigationId),
          c.split,
          true,
          c.merge,
        ),
      });
    const { data, error } = await db
      .from("branch_proposals")
      .select("*")
      .eq("id", c.id)
      .eq("tree_id", treeId)
      .maybeSingle();
    if (error || !data) throw new ResearchError("branch_unavailable", 404);
    await readInvestigation(db, treeId, data.investigation_id);
    const row = data as BranchRow;
    if (c.action === "save") {
      if (row.version !== c.version)
        throw new ResearchError("branch_changed_refresh", 409);
      return Response.json({
        ok: true,
        ...(await saveBranch(row, c.selections)),
      });
    }
    const rpc =
      c.action === "undo"
        ? await db.rpc("branch_undo", {
            p_id: c.id,
            p_commit: c.commit,
            p_preserve: c.preserve,
          })
        : c.action === "defer"
          ? await db.rpc("branch_defer", { p_id: c.id, p_version: c.version })
          : await db.rpc("branch_commit", { p_id: c.id, p_version: c.version });
    if (rpc.error)
      throw new ResearchError(
        rpc.error.code === "42501" ? "forbidden" : "branch_changed_refresh",
        rpc.error.code === "42501" ? 403 : 409,
      );
    if (c.action === "approve" || (c.action === "undo" && c.commit)) {
      revalidateTag(`dashboard:${treeId}`);
      revalidateTag(`tree:${treeId}`);
    }
    return Response.json({ ok: true, result: rpc.data });
  } catch (e) {
    return errorResponse(e);
  }
}
