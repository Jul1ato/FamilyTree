import "server-only";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureFreshSession } from "@/lib/supabase/ensure-session";
import { fetchRawPayload } from "@/lib/tree/fetch";
import { readResearchSettings } from "./settings";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Investigation } from "./contracts";
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class ResearchError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}
export async function researchAccess(treeId: string) {
  if (!UUID_RE.test(treeId)) throw new ResearchError("invalid_tree");
  const db = (await createSupabaseServerClient()) as unknown as SupabaseClient;
  await ensureFreshSession(db);
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) throw new ResearchError("unauthorized", 401);
  const { data, error } = await db
    .from("memberships")
    .select("role")
    .eq("tree_id", treeId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (error) throw new ResearchError("database_unavailable", 503);
  if (!data || !["owner", "admin", "editor"].includes(data.role))
    throw new ResearchError("forbidden", 403);
  return { db, user, treeId };
}
export async function readInvestigation(
  db: SupabaseClient,
  treeId: string,
  id: string,
): Promise<Investigation> {
  if (!UUID_RE.test(id)) throw new ResearchError("invalid_investigation");
  const { data, error } = await db
    .from("research_investigations")
    .select("*")
    .eq("tree_id", treeId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw new ResearchError("research_unavailable", 503);
  if (!data) throw new ResearchError("not_found", 404);
  return data;
}
export async function contextFor(db: SupabaseClient, treeId: string) {
  const payload = await fetchRawPayload(db, treeId, false);
  const persons = payload.persons.filter((p) => p.alive === false && !p.hidden);
  const allowed = new Set(persons.map((p) => p.id));
  const relations = payload.relations.filter(
    (r) => allowed.has(r[0]) && allowed.has(r[1]),
  );
  return {
    persons,
    relations,
    settings: await readResearchSettings(db, treeId),
  };
}
export async function readBody(req: Request): Promise<unknown> {
  // Stream cap also covers chunked bodies; Content-Length alone is not a bound.
  const reader = req.body?.getReader();
  if (!reader) throw new ResearchError("invalid_body");
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 600000) {
      await reader.cancel();
      throw new ResearchError("body_too_large", 413);
    }
    chunks.push(value);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new ResearchError("invalid_json");
  }
}
export function errorResponse(error: unknown) {
  if (error instanceof ResearchError)
    return Response.json(
      { ok: false, error: error.message },
      { status: error.status },
    );
  return Response.json(
    { ok: false, error: "research_failed" },
    { status: 500 },
  );
}
