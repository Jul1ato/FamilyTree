import { NextResponse, type NextRequest } from "next/server";
import { serviceSupabase } from "@/lib/supabase/service";
import { resolveBranchShare, type ShareReader } from "@/lib/tree/branch-share";
import { fetchRawPayload } from "@/lib/tree/fetch";
import { restrictPayloadToBranch } from "@/lib/tree/share-payload";
import { sharePayloadRateLimit, limitByIp } from "@/lib/ratelimit";
import { getClientIp } from "@/lib/request-ip";
import type { TreePerson } from "@/lib/tree/types";

// The interactive viewer's data source for a shared branch — the same
// payload shape /api/trees/{treeId}/payload returns, narrowed to one
// branch and stripped of anything a session-less visitor shouldn't get.
//
// No `since` negotiation: the viewer skips its IndexedDB cache entirely
// in share mode (a bare-treeId cache key would collide with a member's
// own cached copy of the same tree), so every load is a fresh fetch and
// this always ships the full restricted payload.

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const AVATAR_TTL_S = 3600;

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ code: string }> }
) {
  const { code } = await params;

  const { success: rlOk } = await limitByIp(
    sharePayloadRateLimit,
    getClientIp(req.headers)
  );
  if (!rlOk) {
    return NextResponse.json(
      { error: "rate_limited" },
      { status: 429, headers: { "Retry-After": "60" } }
    );
  }

  const sv = serviceSupabase();
  const share = await resolveBranchShare(sv as unknown as ShareReader, code);
  if (!share) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const raw = await fetchRawPayload(sv, share.treeId, false);
  const restricted = restrictPayloadToBranch(
    raw,
    share.rootPersonId,
    share.gensDown
  );
  if (!restricted) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const persons = await signAvatars(sv, restricted.persons);

  return NextResponse.json(
    { payload: { persons, relations: restricted.relations }, version: "" },
    { headers: { "Cache-Control": "no-store" } }
  );
}

async function signAvatars(
  sv: ReturnType<typeof serviceSupabase>,
  persons: TreePerson[]
): Promise<TreePerson[]> {
  const paths = [...new Set(persons.map((p) => p.avatarPath).filter((p): p is string => !!p))];
  if (paths.length === 0) return persons;

  const { data, error } = await sv.storage
    .from("person-avatars")
    .createSignedUrls(paths, AVATAR_TTL_S);
  if (error || !data) {
    // Signing failed for the whole batch — ship without avatars rather
    // than fail the page; cards fall back to initials.
    return persons.map((p) => ({ ...p, avatarPath: null }));
  }

  const urlByPath = new Map<string, string>();
  for (const row of data) {
    if (row.path && row.signedUrl) urlByPath.set(row.path, row.signedUrl);
  }

  return persons.map((p) => ({
    ...p,
    avatarUrl: p.avatarPath ? urlByPath.get(p.avatarPath) ?? undefined : undefined,
    avatarPath: null,
  }));
}
