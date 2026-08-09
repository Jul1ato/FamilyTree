import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

// Refreshes the Supabase session cookies on every request. Without this,
// access tokens expire after 1h and server components see a signed-out
// user even though the browser still has a valid refresh token.
//
// ─── Why the auth cookie is not httpOnly ─────────────────────────────
//
// It used to be set httpOnly here, and only here. That was never the
// whole story: every server action writes the same cookie through
// @supabase/ssr's DEFAULT_COOKIE_OPTIONS, which is `httpOnly: false`, so
// the flag flipped depending on which layer wrote last — false right
// after sign-in, true after the next middleware refresh. Half a
// protection, silently.
//
// It also broke, invisibly, the moment WebAuthn arrived. A security-key
// ceremony can only run in the browser (navigator.credentials), so the
// browser Supabase client has to read the session — and with no cookie
// adapter, @supabase/ssr reads it from `document.cookie`. HttpOnly makes
// that return nothing, so `mfa.webauthn.register()` / `.authenticate()`
// send `jwt: undefined` and GoTrue 401s. Worse, it would have passed a
// manual test: the token written by the sign-in action is readable, so
// the first ceremony works and only sessions older than one refresh
// fail. Browsers won't let document.cookie overwrite an HttpOnly cookie
// either, so there is no self-heal short of signing in again.
//
// What is given up, stated without flattering it: a successful XSS can
// now read the access and refresh tokens, not merely act through the
// page. An enrolled user's token carries `aal2` for the whole session, so
// an exfiltrated token satisfies migration 0051's database check as well
// — 0051 stops a REPLAYED aal1 session, not a stolen aal2 one. It also
// carries enough to call GoTrue directly, including mfa.unenroll(), which
// sidesteps this app's fresh-step-up gate on removing a factor.
//
// What actually holds: the CSP is the first line against XSS in the first
// place; refresh-token rotation with reuse detection is on, so a stolen
// refresh token used alongside the real one revokes the family; and the
// exposure window is one access-token lifetime for the pieces that can't
// be rotated away.
//
// The alternative that keeps HttpOnly is to run the WebAuthn ceremony
// server-side — challenge on the server, navigator.credentials in the
// browser, verify back on the server — instead of using the SDK's
// browser-side register()/authenticate(). That is the better end state
// and a bigger, harder-to-test change than this one; it is written up
// rather than done, deliberately, so the trade-off is visible instead of
// implied.

export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookies: { name: string; value: string; options?: Record<string, unknown> }[]) {
          for (const { name, value } of cookies) {
            request.cookies.set(name, value);
          }
          response = NextResponse.next({ request });
          for (const { name, value, options } of cookies) {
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

  // Touching getUser() forces the SDK to refresh the access token if
  // expired and update the cookies accordingly.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const pathname = request.nextUrl.pathname;
  const isPublic =
    pathname === "/login" ||
    pathname.startsWith("/login/") ||
    pathname === "/privacy" ||
    pathname === "/terms" ||
    pathname.startsWith("/auth/") ||
    // Supabase Send-Email Auth Hook — authenticated via webhook signature,
    // not a user session. Must stay public or signup confirmation fails with
    // "Failed to reach hook after maximum retries".
    pathname.startsWith("/api/auth/") ||
    // Weekly digest cron — a GitHub Actions curl with a Bearer secret and
    // no cookie jar. A redirect here is silent: curl reports 307, the
    // route never runs, and the week looks like a week with no changes.
    pathname.startsWith("/api/cron/") ||
    // Unsubscribe — followed from a mail client, which has no session and
    // no way to get one. Bouncing it to /login would also copy the
    // unsubscribe HMAC into the login URL.
    pathname.startsWith("/api/digest/") ||
    // Shared branch links, opened from an email by a relative who has no
    // account and no way to get one. Also listed in AUTH_REFRESH_SKIP,
    // which already means this line never runs — it is here so that
    // removing it from there degrades to a slow page rather than to a
    // login screen the visitor cannot get past.
    pathname.startsWith("/share/") ||
    // Same link, called via fetch() from the viewer rather than
    // navigated to — also in AUTH_REFRESH_SKIP, which already means
    // this line never runs; kept in sync for the same reason /share/
    // is.
    pathname.startsWith("/api/share/") ||
    pathname.startsWith("/invite/") ||
    pathname.startsWith("/_next") ||
    pathname === "/favicon.ico";

  if (!user && !isPublic) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("next", pathname);
    return NextResponse.redirect(url);
  }

  return response;
}
