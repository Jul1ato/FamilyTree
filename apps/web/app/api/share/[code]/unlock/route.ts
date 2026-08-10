import { NextResponse, type NextRequest } from "next/server";
import { serviceSupabase } from "@/lib/supabase/service";
import { resolveBranchShare, type ShareReader } from "@/lib/tree/branch-share";
import {
  shareUnlockCookieName,
  shareUnlockCookieValue,
  verifySharePassword,
} from "@/lib/tree/share-password";
import { rejectCrossSite, readJsonCapped } from "@/lib/api/csrf";
import { shareUnlockRateLimit, limitByIp } from "@/lib/ratelimit";
import { getClientIp } from "@/lib/request-ip";

// Password check for a view-link. A right answer sets a cookie the
// share page / print page / payload+person routes all read back via
// sharePasswordOk() — see lib/tree/share-password.ts for how that cookie
// works without a server-side session table.
//
// A revoked/unknown code and a passwordless share both answer 404 here:
// there is nothing to "unlock" in either case, and a 404 gives a probe
// no more information than resolveBranchShare's callers already give.

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const COOKIE_MAX_AGE_S = 60 * 60 * 24 * 30; // 30 days

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ code: string }> }
) {
  const crossSite = rejectCrossSite(req);
  if (crossSite) return crossSite;

  const { code } = await params;

  const { success: rlOk } = await limitByIp(shareUnlockRateLimit, getClientIp(req.headers));
  if (!rlOk) {
    return NextResponse.json(
      { ok: false, error: "rate_limited" },
      { status: 429, headers: { "Retry-After": "60" } }
    );
  }

  const parsed = await readJsonCapped<{ password?: string }>(req, 1024);
  if (!parsed.ok) return parsed.response;
  const password = parsed.data?.password;
  if (typeof password !== "string" || password.length === 0) {
    return NextResponse.json({ ok: false, error: "bad_password" }, { status: 400 });
  }

  const sv = serviceSupabase();
  const share = await resolveBranchShare(sv as unknown as ShareReader, code);
  if (!share || !share.passwordHash) {
    return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  }

  if (!verifySharePassword(password, share.passwordHash)) {
    return NextResponse.json({ ok: false, error: "wrong_password" }, { status: 403 });
  }

  const res = NextResponse.json({ ok: true });
  res.cookies.set(shareUnlockCookieName(code), shareUnlockCookieValue(share.passwordHash, code), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: COOKIE_MAX_AGE_S,
  });
  return res;
}
