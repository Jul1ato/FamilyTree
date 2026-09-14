import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureFreshSession } from "@/lib/supabase/ensure-session";
import { fetchTreePayloadIfChanged } from "@/lib/tree/fetch";
import { limitByIp, treePayloadRateLimit } from "@/lib/ratelimit";
import { getClientIp } from "@/lib/request-ip";
import type { SupabaseClient } from "@supabase/supabase-js";

// Revalidation endpoint for the client IndexedDB cache.
//
// The client calls GET /api/trees/{treeId}/payload?since={version}. The
// server computes the current tree version (cheap aggregate), and:
//   * If it matches the client's `since`, returns 204 No Content.
//     (We use 204 rather than 304 because 304 responses with fetch()
//     have awkward semantics around response.body access — 204 is
//     plain and works identically for "no change".)
//   * Otherwise returns { payload, version } as JSON.
//
// RLS is enforced by the user's session cookie — a non-member gets
// empty arrays from the RPC.
//
// Edge runtime: the 99% cache-hit path is a single get_tree_version
// RPC call and a 204 reply. Edge runtime has ~10-50ms cold starts vs
// Node's ~200-500ms, and runs at the POP nearest the user. The full
// payload (~90KB gzipped) stays comfortably under the 4MB edge
// response-body limit, so we use edge for the whole route rather than
// splitting it into two handlers.

export const runtime = "edge";
export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ treeId: string }> }
) {
  const { treeId } = await params;
  const since = req.nextUrl.searchParams.get("since") ?? "";
  const includeHiddenReq =
    req.nextUrl.searchParams.get("includeHidden") === "1";

  if (!/^[0-9a-f-]{36}$/i.test(treeId)) {
    return NextResponse.json({ error: "invalid tree id" }, { status: 400 });
  }

  const db = (await createSupabaseServerClient()) as unknown as SupabaseClient;
  // Middleware skips updateSession() for this route; refresh in-route
  // only if the token is actually near-expiry so tree pages open for
  // hours don't fall off a cliff when the access token expires.
  await ensureFreshSession(db);

  // getSession() decodes the cookie locally (no network round-trip) —
  // cheap enough to use as the rate-limit key without undoing the
  // edge-runtime optimization above.
  const {
    data: { session },
  } = await db.auth.getSession();
  const rlKey = session?.user.id ?? null;
  const { success: rlOk } = rlKey
    ? await treePayloadRateLimit.limit(rlKey)
    : await limitByIp(treePayloadRateLimit, getClientIp(req.headers));
  if (!rlOk) {
    return NextResponse.json(
      { error: "rate_limited" },
      { status: 429, headers: { "Retry-After": "60" } }
    );
  }

  // Only forward includeHidden to the RPC when the caller is actually
  // owner or admin. The RPC does the same check server-side, so this
  // is defense-in-depth; doing it here also lets us skip the version
  // short-circuit correctly.
  let includeHidden = false;
  if (includeHiddenReq) {
    const { data: canManage } = await (db as unknown as {
      rpc: (
        fn: string,
        args: Record<string, unknown>
      ) => Promise<{ data: unknown; error: unknown }>;
    }).rpc("can_manage_privacy", { t: treeId });
    includeHidden = canManage === true;
  }

  try {
    const started=performance.now();
    const { version, payload } = await fetchTreePayloadIfChanged(
      db,
      treeId,
      since,
      includeHidden
    );
    if (payload === null) {
      return new NextResponse(null, { status: 204,headers:{'Cache-Control':'private, no-store','Server-Timing':`supabase;dur=${(performance.now()-started).toFixed(1)}`} });
    }
    return NextResponse.json({ payload, version },{headers:{'Cache-Control':'private, no-store','Server-Timing':`supabase;dur=${(performance.now()-started).toFixed(1)}`}});
  } catch (err) {
    const code=err && typeof err==='object' && 'code' in err?err.code:null;
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "unknown" },
      { status: code==='PT403'?403:code==='PT503'?503:500,headers:{'Cache-Control':'private, no-store'} }
    );
  }
}
