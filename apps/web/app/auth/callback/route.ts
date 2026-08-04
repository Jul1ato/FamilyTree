import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import type { EmailOtpType } from "@supabase/supabase-js";
import { isNewlyCreatedUser, resolveOpenInvite } from "@/lib/auth/invite-gate";
import { sanitizeAppPath } from "@/lib/auth/safe-path";

// Handles two distinct email-link flows:
//
//   1. PKCE (?code=...) — OAuth and links that go through
//      https://PROJECT.supabase.co/auth/v1/verify then redirect here.
//
//   2. OTP (?token_hash=...&type=signup|recovery|email_change) — used by
//      our Send-Email Auth Hook, which links straight here with token_hash.
//      Also accepts legacy ?token= as an alias for token_hash.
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
  // Send-email hook links use token_hash; some older/broken links used token=.
  const tokenHash =
    url.searchParams.get("token_hash") ?? url.searchParams.get("token");
  const type = url.searchParams.get("type") as EmailOtpType | null;
  // After a successful recovery OTP, prefer a clean relative redirect.
  // Absolute, protocol-relative or backslash-escaped `next` values would
  // open-redirect (this Location header is absolute, so an escape here is
  // a real off-site redirect); malformed ones have also caused client
  // navigation crashes. One shared rule, tested in tests/security.
  const next = sanitizeAppPath(url.searchParams.get("next") ?? "/trees");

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
            // No httpOnly, matching lib/supabase/middleware.ts — see the
            // long note there. This route mints the session for every
            // Google sign-in, email confirmation and recovery link, so
            // setting it here and not there would leave the flag flipping
            // by whichever layer wrote last, and would blind the browser
            // Supabase client that the WebAuthn ceremonies run on.
            response.cookies.set(name, value, {
              ...options,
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

  // Invite-only signup: Google OAuth can mint a brand-new auth.users row
  // without going through our signUp action. Reject those unless `next`
  // carries a still-open invite. Email confirmations are already gated at
  // signUp time — don't delete those users if the invite later expires.
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const provider = user?.app_metadata?.provider;
  const isOAuthSignup = provider === "google";
  if (user && isOAuthSignup && isNewlyCreatedUser(user.created_at)) {
    const invite = await resolveOpenInvite(next);
    if (!invite.ok) {
      try {
        const { serviceSupabase } = await import("@/lib/supabase/service");
        await serviceSupabase().auth.admin.deleteUser(user.id);
      } catch {
        // Best-effort cleanup — still sign out locally below.
      }
      await supabase.auth.signOut();
      const blocked = NextResponse.redirect(
        new URL(
          `/login?mode=signup&error=${encodeURIComponent("Signup requires a valid invite link.")}&next=${encodeURIComponent(next)}`,
          request.url
        )
      );
      // Clear any session cookies that exchangeCodeForSession already set
      // on `response` by copying Set-Cookie clears onto the error redirect.
      for (const c of response.cookies.getAll()) {
        blocked.cookies.set(c.name, "", { path: "/", maxAge: 0 });
      }
      return blocked;
    }
  }

  // After email confirm / OAuth, join an open invite in `next` and send
  // existing members away from marketing's /trees/new dead-end.
  if (user) {
    const { resolvePostAuthDestination } = await import(
      "@/lib/auth/post-auth-destination"
    );
    const dest = await resolvePostAuthDestination(supabase, user.id, next);
    if (dest !== next) {
      const rewritten = NextResponse.redirect(new URL(dest, request.url));
      for (const c of response.cookies.getAll()) {
        rewritten.cookies.set(c.name, c.value);
      }
      return rewritten;
    }
  }

  return response;
}
