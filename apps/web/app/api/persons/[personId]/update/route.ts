import { ExplanationSchema, type Explanation } from "@/lib/collaboration/types";
import { NextResponse, type NextRequest } from "next/server";
import {
  updatePerson,
  type PersonEdits,
  type UpdatePersonResult,
} from "@/app/t/[treeId]/tree/[personId]/actions";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { limitByIp, personUpdateRateLimit } from "@/lib/ratelimit";
import { getClientIp } from "@/lib/request-ip";
import { rejectCrossSite, readJsonCapped } from "@/lib/api/csrf";

// Person drawer save. Separate from GET /api/persons/[id] so that route
// can stay on Edge while this one runs on Node (server actions / logger).
// Using a Route Handler (not invoking the Server Action from the client)
// avoids Next soft-refreshing the RSC layout after save — that refresh
// was producing the "Application error" white screen on the tree page.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ personId: string }> },
) {
  const crossSite = rejectCrossSite(req);
  if (crossSite) return crossSite;

  const { personId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(personId)) {
    return NextResponse.json(
      {
        ok: false,
        error: "validation",
        message: "Invalid person id.",
      } satisfies UpdatePersonResult,
      { status: 400 },
    );
  }

  const db = await createSupabaseServerClient();
  const {
    data: { session },
  } = await db.auth.getSession();
  const rlKey = session?.user.id ?? null;
  const { success: rlOk } = rlKey
    ? await personUpdateRateLimit.limit(rlKey)
    : await limitByIp(personUpdateRateLimit, getClientIp(req.headers));
  if (!rlOk) {
    return NextResponse.json(
      {
        ok: false,
        error: "unknown",
        message: "Too many updates. Slow down.",
      } satisfies UpdatePersonResult,
      { status: 429, headers: { "Retry-After": "60" } },
    );
  }

  const parsedBody = await readJsonCapped<{
    treeId?: string;
    expectedUpdatedAt?: string;
    edits?: PersonEdits;
    explanation?: Explanation;
  }>(req);
  if (!parsedBody.ok) return parsedBody.response;
  const body = parsedBody.data;

  const treeId = typeof body.treeId === "string" ? body.treeId : "";
  const expectedUpdatedAt =
    typeof body.expectedUpdatedAt === "string" ? body.expectedUpdatedAt : "";
  if (!/^[0-9a-f-]{36}$/i.test(treeId) || !body.edits || !expectedUpdatedAt) {
    return NextResponse.json(
      {
        ok: false,
        error: "validation",
        message: "treeId, expectedUpdatedAt, and edits are required.",
      } satisfies UpdatePersonResult,
      { status: 400 },
    );
  }

  if (
    body.explanation !== undefined &&
    !ExplanationSchema.safeParse(body.explanation).success
  )
    return NextResponse.json(
      { ok: false, error: "validation", message: "Invalid explanation" },
      { status: 400 },
    );
  try {
    const result = await updatePerson(
      treeId,
      personId,
      expectedUpdatedAt,
      body.edits,
      body.explanation,
    );
    const status = result.ok
      ? 200
      : result.error === "forbidden"
        ? 403
        : result.error === "conflict"
          ? 409
          : result.error === "validation"
            ? 400
            : 500;
    return NextResponse.json(result, { status });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error: "unknown",
        message: err instanceof Error ? err.message : "Update failed.",
      } satisfies UpdatePersonResult,
      { status: 500 },
    );
  }
}
