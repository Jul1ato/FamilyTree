import { NextResponse, type NextRequest } from "next/server";
import { serviceSupabase } from "@/lib/supabase/service";
import { resolveBranchShare, type ShareReader } from "@/lib/tree/branch-share";
import { fetchRawPayload } from "@/lib/tree/fetch";
import { buildIndexes } from "@/lib/tree/indexes";
import { computeRelatedSet } from "@/lib/tree/pedigree-v3";
import { isConsideredLiving } from "@/lib/tree/share-payload";
import { shareUnlockCookieName, sharePasswordOk } from "@/lib/tree/share-password";
import { sharePersonRateLimit, limitByIp } from "@/lib/ratelimit";
import { getClientIp } from "@/lib/request-ip";

// Lazy-loader for the one field the share payload omits on purpose:
// notes. Mirrors /api/persons/{personId} in shape — {id, notes,
// birthDateRaw, deathDateRaw} — so PersonDrawer's patch logic doesn't
// need to know which one it called. Raw dates stay null here always:
// the notes toggle exposes notes, not the birth/death strings hidden
// from every other share view.
//
// Every failure mode answers 404, deliberately uniform: a revoked or
// password-locked link, a share with notes off, a person outside the
// shared scope, and (when hideLiving is on) a living person, must all be
// indistinguishable to a visitor guessing at UUIDs. The last one is
// deliberately non-orthogonal to showNotes: hideLiving means "no details
// about this living person", and notes are details.

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const UUID = /^[0-9a-f-]{36}$/i;

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ code: string; personId: string }> }
) {
  const { code, personId } = await params;

  if (!UUID.test(personId)) {
    return NextResponse.json({ error: "invalid person id" }, { status: 400 });
  }

  const { success: rlOk } = await limitByIp(
    sharePersonRateLimit,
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
  if (!share || !share.showNotes) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const unlockCookie = req.cookies.get(shareUnlockCookieName(code))?.value;
  if (!sharePasswordOk(share.passwordHash, code, unlockCookie)) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const payload = await fetchRawPayload(sv, share.treeId, false);
  const indexes = buildIndexes(payload);
  if (!indexes.personById.has(share.rootPersonId)) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  const allowed = computeRelatedSet(indexes, share.rootPersonId, share.mode, {
    gensUp: share.gensUp,
    gensDown: share.gensDown,
  });
  if (!allowed.has(personId)) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  if (share.hideLiving) {
    const target = indexes.personById.get(personId);
    if (target && isConsideredLiving(target, new Date().getFullYear())) {
      return NextResponse.json({ error: "not found" }, { status: 404 });
    }
  }

  const { data, error } = await sv
    .from("persons")
    .select("id, notes")
    .eq("id", personId)
    .maybeSingle();
  if (error || !data) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  return NextResponse.json(
    {
      id: data.id as string,
      notes: (data.notes as string | null) ?? "",
      birthDateRaw: null,
      deathDateRaw: null,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
