import { updateSession } from "@/lib/supabase/middleware";
import { NextResponse, type NextRequest } from "next/server";

const SUPABASE_HOST = process.env.NEXT_PUBLIC_SUPABASE_URL
  ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).host
  : "*.supabase.co";

const CSP = [
  "default-src 'self'",
  `connect-src 'self' https://${SUPABASE_HOST} wss://${SUPABASE_HOST}`,
  // 'unsafe-eval' is required by Next.js dev mode's React Refresh /
  // HMR runtime. Stripped from production CSP via the dev-only check.
  process.env.NODE_ENV === "development"
    ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'"
    : "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: https://${SUPABASE_HOST}`,
  "font-src 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

// Paths that handle their own auth freshness via ensureFreshSession()
// inside the route/layout. Skipping updateSession() here saves the
// supabase.auth.getUser() network round-trip (~50-150ms) on every
// matching request — a major win for /trees → /t/{id} navigation and
// intra-tree tab switches, where the layout re-runs per click.
//
// The route/layout is responsible for calling ensureFreshSession(db)
// right after createSupabaseServerClient(); it only hits the network
// when the token is actually near-expiry.
//
// Also covered:
//   * /api/trees/{id}/payload and /api/persons/{id}  (RLS-backed APIs)
//   * /t/{id} and every sub-path                     (tree layout refresh)
const AUTH_REFRESH_SKIP = [
  /^\/api\/trees\/[0-9a-f-]{36}\/payload\b/,
  /^\/api\/persons\/[0-9a-f-]{36}\b/,
  /^\/t\/[0-9a-f-]{36}(\/|$)/,
  // /trees (list) and its sub-routes: the page handler owns its own
  // freshness via ensureFreshSession(). Skipping updateSession() here
  // makes "Back to trees" feel immediate when the router cache is cold.
  /^\/trees(\/|$)/,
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
