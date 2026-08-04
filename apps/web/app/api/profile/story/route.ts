import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { profileStoryRateLimit } from "@/lib/ratelimit";
import { rejectCrossSite, readJsonCapped } from "@/lib/api/csrf";

// The account-settings half of the story unsubscribe. Same shape as
// api/profile/digest — a single self-owned boolean, written by the
// user's own client so profiles_self_update (0026) is the only thing
// that has to be right.
//
// Separate route rather than one endpoint taking a `kind`: the two
// columns are independent settings with independent rate limits, and a
// single route that decides which column to write from request data is
// exactly the shape that eventually writes the wrong one.
//
// The wire field is `enabled` rather than the column's `story_opt_out`:
// a checkbox that means "yes, email me" reads backwards everywhere else
// if the negation leaks out of the database.

export async function POST(req: Request) {
  const crossSite = rejectCrossSite(req);
  if (crossSite) return crossSite;

  const parsed = await readJsonCapped<{ enabled?: unknown }>(req, 1024);
  if (!parsed.ok) return parsed.response;
  const enabled = parsed.data?.enabled;
  if (typeof enabled !== "boolean") {
    return NextResponse.json({ ok: false, error: "bad_value" }, { status: 400 });
  }

  const db = await createSupabaseServerClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  // Nothing to store for a signed-out visitor, and nothing to complain
  // about either — matches the locale and digest routes' behaviour.
  if (!user) return NextResponse.json({ ok: true, signedIn: false });

  const { success: rlOk } = await profileStoryRateLimit.limit(user.id);
  if (!rlOk) {
    return NextResponse.json(
      { ok: false, error: "rate_limited" },
      { status: 429, headers: { "Retry-After": "60" } }
    );
  }

  const { error } = await db
    .from("profiles")
    .update({ story_opt_out: !enabled })
    .eq("id", user.id);
  if (error) {
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
