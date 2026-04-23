import { updateSession } from "@/lib/supabase/middleware";
import { NextResponse, type NextRequest } from "next/server";

const SUPABASE_HOST = process.env.NEXT_PUBLIC_SUPABASE_URL
  ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).host
  : "*.supabase.co";

const CSP = [
  "default-src 'self'",
  `connect-src 'self' https://${SUPABASE_HOST} wss://${SUPABASE_HOST}`,
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: https://${SUPABASE_HOST}`,
  "font-src 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

// Authenticated JSON endpoints that handle their own auth via RLS on
// the session cookie. Skipping updateSession() for these saves the
// supabase.auth.getUser() network round-trip (~50-100ms). Tokens still
// refresh on the preceding page navigation, which DOES run through
// updateSession — the tree viewer revalidation/drawer lazy-load both
// happen after the page is already mounted with fresh cookies.
const AUTH_REFRESH_SKIP = [
  /^\/api\/trees\/[0-9a-f-]{36}\/payload\b/,
  /^\/api\/persons\/[0-9a-f-]{36}\b/,
];

export async function middleware(request: NextRequest) {
  const skipSessionRefresh = AUTH_REFRESH_SKIP.some((r) =>
    r.test(request.nextUrl.pathname)
  );
  const response = skipSessionRefresh
    ? NextResponse.next({ request })
    : await updateSession(request);
  response.headers.set("Content-Security-Policy", CSP);
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
  if (request.nextUrl.protocol === "https:") {
    response.headers.set(
      "Strict-Transport-Security",
      "max-age=63072000; includeSubDomains; preload"
    );
  }
  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)).*)",
  ],
};
