import { z } from "zod";
import {
  researchAccess,
  readBody,
  errorResponse,
  ResearchError,
} from "@/lib/records/research/access";
import { branchesEnabled } from "@/lib/records/branches/service";
import {
  researchEnabled,
  queueConfigured,
} from "@/lib/records/research/runtime";
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ treeId: string }> },
) {
  try {
    const { treeId } = await params,
      { db } = await researchAccess(treeId);
    if (!branchesEnabled() || !researchEnabled())
      return Response.json({ ok: true, available: false });
    const { data, error } = await db
      .from("branch_discovery_settings")
      .select("enabled")
      .eq("tree_id", treeId)
      .maybeSingle();
    if (error) throw new ResearchError("settings_unavailable", 503);
    return Response.json({
      ok: true,
      available: true,
      enabled: data?.enabled ?? false,
      queueConfigured: queueConfigured(),
    });
  } catch (e) {
    return errorResponse(e);
  }
}
export async function POST(
  req: Request,
  { params }: { params: Promise<{ treeId: string }> },
) {
  try {
    const { treeId } = await params,
      { db } = await researchAccess(treeId);
    if (!branchesEnabled() || !researchEnabled())
      throw new ResearchError("branch_disabled", 503);
    const body = z
      .object({ enabled: z.boolean() })
      .safeParse(await readBody(req));
    if (!body.success) throw new ResearchError("invalid_request");
    if (body.data.enabled && !queueConfigured())
      throw new ResearchError("queue_not_configured", 503);
    const { error } = await db.rpc("branch_discovery_toggle", {
      p_tree: treeId,
      p_enabled: body.data.enabled,
    });
    if (error)
      throw new ResearchError(
        error.code === "42501"
          ? "owner_or_admin_required"
          : "settings_unavailable",
        error.code === "42501" ? 403 : 503,
      );
    // The durable due row is picked up by the existing recovery scheduler.
    return Response.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
