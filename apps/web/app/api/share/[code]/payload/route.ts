import { NextResponse, type NextRequest } from "next/server";
import { serviceSupabase } from "@/lib/supabase/service";
import { resolveBranchShare, type ShareReader } from "@/lib/tree/branch-share";
import { fetchRawPayload } from "@/lib/tree/fetch";
import { restrictPayloadToShare } from "@/lib/tree/share-payload";
import { sharePayloadRateLimit, limitByIp } from "@/lib/ratelimit";
import { getClientIp } from "@/lib/request-ip";
import type { TreePerson } from "@/lib/tree/types";

// The interactive viewer's data source for a shared branch — the same
// payload shape /api/trees/{treeId}/payload returns, narrowed to the
// share's scope and stripped of anything a session-less visitor
// shouldn't get.
//
// No `since` negotiation: the viewer skips its IndexedDB cache entirely
// in share mode (a bare-treeId cache key would collide with a member's
// own cached copy of the same tree), so every load is a fresh fetch and
// this always ships the full restricted payload.

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const AVATAR_TTL_S = 3600;
// createSignedUrls has no documented hard cap, but a single request body
// with thousands of storage paths (an "everyone" share of a 13k-person
// tree) is the kind of request nobody has tested. Chunking keeps each
// call small and lets one bad chunk fail without taking every avatar
// down with it.
const AVATAR_CHUNK_SIZE = 100;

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
  const restricted = restrictPayloadToShare(raw, {
    rootPersonId: share.rootPersonId,
    mode: share.mode,
    gensUp: share.gensUp,
    gensDown: share.gensDown,
    showPhotos: share.showPhotos,
  });
  if (!restricted) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const persons = share.showPhotos
    ? await signAvatars(sv, restricted.persons)
    : restricted.persons;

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

  const urlByPath = new Map<string, string>();
  for (let i = 0; i < paths.length; i += AVATAR_CHUNK_SIZE) {
    const chunk = paths.slice(i, i + AVATAR_CHUNK_SIZE);
    const { data, error } = await sv.storage
      .from("person-avatars")
      .createSignedUrls(chunk, AVATAR_TTL_S);
    if (error || !data) {
      // Signing failed for this chunk only — its avatars fall back to
      // initials; the rest of the batch is unaffected.
      continue;
    }
    for (const row of data) {
      if (row.path && row.signedUrl) urlByPath.set(row.path, row.signedUrl);
    }
  }

  return persons.map((p) => ({
    ...p,
    avatarUrl: p.avatarPath ? urlByPath.get(p.avatarPath) ?? undefined : undefined,
    avatarPath: null,
  }));
}
