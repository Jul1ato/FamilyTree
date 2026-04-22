import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase/server";

// Handles two distinct email-link flows:
//
//   1. PKCE (?code=...) — OAuth, magic link, and email confirmations when
//      the Supabase email template uses `{{ .ConfirmationURL }}`. Supabase
//      redirects here after verifying the one-time token, and we exchange
//      the code for a session.
//
//   2. OTP (?token_hash=...&type=signup|recovery|email_change) — used when
//      the email template embeds {{ .TokenHash }} directly, or when the
//      Supabase project defaults to the OTP flow. We call verifyOtp().
//
// Before this change only flow (1) worked; flow (2) silently redirected
// without ever creating a session, which matches the "link had no effect"
// symptom users report.

export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type") as EmailOtpType | null;
  const next = url.searchParams.get("next") ?? "/trees";

  const db = await createSupabaseServerClient();

  if (code) {
    const { error } = await db.auth.exchangeCodeForSession(code);
    if (error) {
      return NextResponse.redirect(
        new URL(`/login?error=${encodeURIComponent(error.message)}`, request.url)
      );
    }
  } else if (tokenHash && type) {
    const { error } = await db.auth.verifyOtp({ token_hash: tokenHash, type });
    if (error) {
      return NextResponse.redirect(
        new URL(`/login?error=${encodeURIComponent(error.message)}`, request.url)
      );
    }
  } else {
    // No recognizable auth payload — send the user back to login with a
    // hint rather than silently redirecting to /trees where they'd still
    // be logged out and wonder what happened.
    return NextResponse.redirect(
      new URL(
        `/login?error=${encodeURIComponent("The verification link is missing its token. Request a new email and try again.")}`,
        request.url
      )
    );
  }

  return NextResponse.redirect(new URL(next, request.url));
}
