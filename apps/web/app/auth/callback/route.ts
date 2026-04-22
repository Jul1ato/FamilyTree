import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import type { EmailOtpType } from "@supabase/supabase-js";

// Handles two distinct email-link flows:
//
//   1. PKCE (?code=...) — OAuth, magic link, and email confirmations when
//      the Supabase email template uses `{{ .ConfirmationURL }}`.
//
//   2. OTP (?token_hash=...&type=signup|recovery|email_change) — used when
//      the email template embeds {{ .TokenHash }} directly.
//
// Cookie handling note: we deliberately do NOT use the shared
// createSupabaseServerClient() helper here. That helper writes cookies
// via `cookies()` from next/headers, which is not reliably attached to
// a NextResponse constructed with `NextResponse.redirect()`. On the
// callback route this silently drops the session cookies: verifyOtp
// returns success server-side, but the browser never receives the
// Set-Cookie header, so the user stays logged out — matching the
// "clicked the link, nothing happened" symptom. Constructing the
// redirect response first and binding Supabase's setAll to
// response.cookies.set() guarantees the cookies reach the client.

export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type") as EmailOtpType | null;
  const next = url.searchParams.get("next") ?? "/trees";

  const response = NextResponse.redirect(new URL(next, request.url));

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookies: { name: string; value: string; options?: Record<string, unknown> }[]) {
          for (const { name, value, options } of cookies) {
            response.cookies.set(name, value, {
              ...options,
              httpOnly: true,
              sameSite: "lax",
              secure: process.env.NODE_ENV === "production",
            });
          }
        },
      },
    }
  );

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) {
      return NextResponse.redirect(
        new URL(`/login?error=${encodeURIComponent(error.message)}`, request.url)
      );
    }
  } else if (tokenHash && type) {
    const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
    if (error) {
      return NextResponse.redirect(
        new URL(`/login?error=${encodeURIComponent(error.message)}`, request.url)
      );
    }
  } else {
    return NextResponse.redirect(
      new URL(
        `/login?error=${encodeURIComponent("The verification link is missing its token. Request a new email and try again.")}`,
        request.url
      )
    );
  }

  return response;
}
