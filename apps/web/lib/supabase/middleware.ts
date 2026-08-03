import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

// Refreshes the Supabase session cookies on every request. Without this,
// access tokens expire after 1h and server components see a signed-out
// user even though the browser still has a valid refresh token.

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
              httpOnly: true,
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
