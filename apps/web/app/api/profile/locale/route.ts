import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { profileLocaleRateLimit } from "@/lib/ratelimit";

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as {
    locale?: string;
  } | null;
  const locale = body?.locale;
  if (locale !== "nl" && locale !== "en") {
    return NextResponse.json({ ok: false, error: "bad_locale" }, { status: 400 });
  }

  const db = await createSupabaseServerClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  // Signed-out visitors keep their cookie-only locale; nothing to do here.
  if (!user) return NextResponse.json({ ok: true, signedIn: false });

  const { success: rlOk } = await profileLocaleRateLimit.limit(user.id);
  if (!rlOk) {
    return NextResponse.json(
      { ok: false, error: "rate_limited" },
      { status: 429, headers: { "Retry-After": "60" } }
    );
  }

  const { error } = await db
    .from("profiles")
    .update({ locale })
    .eq("id", user.id);
  if (error) {
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
