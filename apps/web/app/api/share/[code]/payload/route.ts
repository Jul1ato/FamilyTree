import { NextResponse, type NextRequest } from "next/server";
import { serviceSupabase } from "@/lib/supabase/service";
import { resolveBranchShare, type ShareReader } from "@/lib/tree/branch-share";
import { fetchRawPayload } from "@/lib/tree/fetch";
import { restrictPayloadToShare } from "@/lib/tree/share-payload";
import { shareUnlockCookieName, sharePasswordOk } from "@/lib/tree/share-password";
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
// A large "everyone" share can need ~130 chunk calls; running them one
// at a time made the share page's first load visibly slow. Storage
// signing has no meaningful server-side cost per call, so a handful in
// flight at once is safe.
const AVATAR_CHUNK_CONCURRENCY = 6;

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

  // Same uniform-404 contract as an unknown/revoked code: a locked share
  // with no unlock cookie has nothing to hand back.
  const unlockCookie = req.cookies.get(shareUnlockCookieName(code))?.value;
  if (!sharePasswordOk(share.passwordHash, code, unlockCookie)) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const raw = await fetchRawPayload(sv, share.treeId, false);
  const restricted = restrictPayloadToShare(raw, {
    rootPersonId: share.rootPersonId,
    mode: share.mode,
    gensUp: share.gensUp,
    gensDown: share.gensDown,
    showPhotos: share.showPhotos,
    hideLiving: share.hideLiving,
    yearOnlyDates: share.yearOnlyDates,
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

  const chunks: string[][] = [];
  for (let i = 0; i < paths.length; i += AVATAR_CHUNK_SIZE) {
    chunks.push(paths.slice(i, i + AVATAR_CHUNK_SIZE));
  }

  const urlByPath = new Map<string, string>();
  let nextChunk = 0;
  async function worker() {
    for (;;) {
      const i = nextChunk++;
      if (i >= chunks.length) return;
      const { data, error } = await sv.storage
        .from("person-avatars")
        .createSignedUrls(chunks[i], AVATAR_TTL_S);
      if (error || !data) {
        // Signing failed for this chunk only — its avatars fall back to
        // initials; the rest of the batch is unaffected.
        continue;
      }
      for (const row of data) {
        if (row.path && row.signedUrl) urlByPath.set(row.path, row.signedUrl);
      }
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(AVATAR_CHUNK_CONCURRENCY, chunks.length) }, worker)
  );

  return persons.map((p) => ({
    ...p,
    avatarUrl: p.avatarPath ? urlByPath.get(p.avatarPath) ?? undefined : undefined,
    avatarPath: null,
  }));
}
