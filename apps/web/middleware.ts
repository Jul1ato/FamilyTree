import { updateSession } from "@/lib/supabase/middleware";
import { NextResponse, type NextRequest } from "next/server";

const SUPABASE_HOST = process.env.NEXT_PUBLIC_SUPABASE_URL
  ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).host
  : "*.supabase.co";

// challenges.cloudflare.com hosts the Turnstile CAPTCHA script + iframe.
function buildCsp(nonce: string): string {
  return [
    "default-src 'self'",
    // blob: is for Weerzien's 3D head: the splat SDK unpacks the avatar
    // ZIP in memory, hands the inner files (skin.glb, animation.glb) to
    // three.js as object URLs, and the GLTF loader FETCHES those blob:
    // URLs — without blob: here the head dies at LoadGLTF with a CSP
    // refusal. A blob: URL only ever names bytes this page itself
    // created, so this widens nothing an attacker couldn't already do
    // with the script access they'd need to mint one.
    `connect-src 'self' blob: https://${SUPABASE_HOST} wss://${SUPABASE_HOST}`,
    // Dev: React Refresh / HMR needs 'unsafe-eval' and injects inline
    // scripts without nonces, so keep 'unsafe-inline' there. Prod: every
    // inline script gets the per-request nonce (Next.js picks it up from
    // the request's Content-Security-Policy header); 'strict-dynamic'
    // lets nonce-trusted scripts load their own chunks (and Turnstile);
    // the host entries are the fallback for pre-CSP3 browsers.
    process.env.NODE_ENV === "development"
      // 'wasm-unsafe-eval' is for Weerzien's 3D head: the gaussian-splat
      // renderer compiles a small WASM depth sorter at runtime
      // (WebAssembly.compile), which plain 'unsafe-eval' covers in dev but
      // prod must allow explicitly. It permits ONLY WebAssembly
      // compilation — not JS eval.
      ? "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://challenges.cloudflare.com"
      : `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' 'wasm-unsafe-eval' https://challenges.cloudflare.com`,
    "frame-src https://challenges.cloudflare.com",
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: https://${SUPABASE_HOST}`,
    // Weerzien's premium voice arrives as an audio/mpeg blob from our own
    // TTS proxy and is played from a blob: URL. Without this directive
    // media falls back to default-src 'self', which does NOT cover blob:,
    // and the <audio> element fails silently — no console error the user
    // would see, just a portrait that never speaks. WebRTC media (the
    // moving portrait) is deliberately absent: peer-connection tracks are
    // not governed by CSP at all.
    "media-src 'self' blob:",
    // Weerzien's 3D head again: the splat SDK builds its depth-sorter
    // workers from Blob URLs (new Worker(URL.createObjectURL(...))).
    // Without a worker-src directive that falls back to script-src, where
    // blob: can satisfy neither 'self' nor the nonce, and Chrome blocks
    // worker creation outright — the head never draws. The workers
    // inherit this document's CSP, so their WASM stays governed by
    // script-src's 'wasm-unsafe-eval'.
    "worker-src 'self' blob:",
    "font-src 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");
}

// The medical-document proxy serves a PDF or an image as the top-level
// document, and the app CSP breaks that: Chrome renders PDFs through an
// internal plugin that `object-src 'none'` blocks outright, so the tab
// shows an empty frame with a console error and no way forward.
//
// The answer is a narrower policy for that one path, not no policy. This
// one allows exactly the plugin and nothing else — no scripts, no
// stylesheets, no network, no framing — which is a stricter document
// policy than the app's own. Combined with the route's nosniff and its
// server-side Content-Type allowlist, an unexpected payload still cannot
// execute anything on our origin.
const DOCUMENT_VIEWER_PATHS = [/^\/api\/medical-docs\//];

const DOCUMENT_VIEWER_CSP = [
  "default-src 'none'",
  "object-src 'self'",
  "img-src 'self' blob: data:",
  "style-src 'unsafe-inline'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'none'",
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
  // Queue deliveries authenticate by signature; Records APIs authenticate in-route.
  /^\/api\/records\/worker\/?$/,
  /^\/api\/trees\/[0-9a-f-]{36}\/records\//,
  /^\/api\/trees\/[0-9a-f-]{36}\/payload\b/,
  /^\/api\/persons\/[0-9a-f-]{36}\b/,
  // Undo from the change feed — same treatment as the person update it
  // ultimately calls. It authenticates in-route and answers 403 for a
  // signed-out caller; a redirect to /login would be followed by fetch()
  // and come back as a 200 HTML page, which reads as "undo succeeded".
  /^\/api\/changes\//,
  // "Ask AI" — same reasoning. The panel reads the route's own JSON, so
  // a bounce to /login arrives as a 200 page of HTML it can only report
  // as a generic failure; answering 401 in-route lets it say "you're
  // signed out" instead. Freshness is handled by ensureFreshSession().
  /^\/api\/trees\/[0-9a-f-]{36}\/ai\//,
  // Record finds (Vondsten) — the drawer badge and the finds inbox both
  // fetch this from the client. Same reasoning as /ai/ above: it answers
  // 401 in-route, and a redirect to /login would be followed by fetch()
  // and read as a silently empty list rather than "you're signed out".
  /^\/api\/trees\/[0-9a-f-]{36}\/hints\b/,
  // Avatar proxy — authenticates in-route (ensureFreshSession + membership).
  /^\/api\/avatars\//,
  // 3D model proxy (Weerzien Phase E) — same in-route auth as avatars;
  // fetched by the splat SDK via XHR, where a login redirect would read
  // as a corrupt ZIP rather than "signed out".
  /^\/api\/models\//,
  // History's actor list + header stats — fetched once per page mount by
  // the client, independent of the URL's filter state. Same reasoning as
  // /ai/ and /hints above: authenticates in-route via ensureFreshSession
  // and answers 401 directly rather than a redirect fetch() would read
  // as success.
  /^\/api\/trees\/[0-9a-f-]{36}\/changes\/actors\b/,
  // A member profile's contribution grid — fetched by the client once
  // the browser's timezone is known, for the same reasons as the actor
  // list above: it authenticates in-route and answers 401 directly,
  // where a redirect to /login would come back to fetch() as a 200 page
  // of HTML and read as an empty year of activity.
  /^\/api\/trees\/[0-9a-f-]{36}\/members\/[0-9a-f-]{36}\/activity\b/,
  // Cross-tree search from the trees overview. Type-ahead, so it fires
  // several times per query; paying for a session round-trip on each one
  // would be the slowest part of the search. It answers 401 in-route for
  // a signed-out caller, for the same reason /api/changes does.
  /^\/api\/search\//,
  // Cron and unsubscribe authenticate on a shared secret and an HMAC
  // respectively. Neither carries a session cookie, so refreshing one is
  // a guaranteed-useless round-trip on every call.
  /^\/api\/cron\//,
  /^\/api\/digest\//,
  // Shared branch links. The visitor is a relative with no account, so
  // there is no session to refresh — and the page authenticates on the
  // code in the URL, which is the whole of its credential.
  /^\/share\//,
  // The interactive viewer's own payload fetch for a shared branch —
  // same reasoning, called via fetch() from the client rather than
  // navigated to, so it must answer directly rather than redirect.
  /^\/api\/share\//,
  /^\/t\/[0-9a-f-]{36}(\/|$)/,
  // The PWA manifest. The browser fetches it credential-less when
  // installing/launching from the home screen; a session refresh could
  // only bounce that fetch to /login and break the install. (The icon
  // files are already outside the matcher via its .png exclusion.)
  /^\/manifest\.webmanifest$/,
  // /trees (list) and its sub-routes: the page handler owns its own
  // freshness via ensureFreshSession(). Skipping updateSession() here
  // makes "Back to trees" feel immediate when the router cache is cold.
  /^\/trees(\/|$)/,
];

export async function middleware(request: NextRequest) {
  // Per-request CSP nonce. Set on the *request* headers (before the
  // response is built) so Next.js applies it to its own inline scripts
  // and app code can read it via headers().get("x-nonce"). Mutating
  // request.headers is the same mechanism updateSession() already relies
  // on for cookie forwarding via NextResponse.next({ request }).
  const nonce = btoa(crypto.randomUUID());
  const csp = buildCsp(nonce);
  request.headers.set("x-nonce", nonce);
  // Overwrite client input: layouts use this to resume private deep links after login/MFA.
  request.headers.set("x-app-pathname", request.nextUrl.pathname);
  request.headers.set("content-security-policy", csp);

  const skipSessionRefresh = AUTH_REFRESH_SKIP.some((r) =>
    r.test(request.nextUrl.pathname)
  );
  const response = skipSessionRefresh
    ? NextResponse.next({ request })
    : await updateSession(request);
  const isDocumentViewer = DOCUMENT_VIEWER_PATHS.some((r) =>
    r.test(request.nextUrl.pathname)
  );
  response.headers.set(
    "Content-Security-Policy",
    isDocumentViewer ? DOCUMENT_VIEWER_CSP : csp
  );
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
  // Share pages already carry a noindex meta tag, but that only covers
  // HTML — the JSON payload route and the print page have no <meta> to
  // put it in. A header-level directive covers all of /share/* and
  // /api/share/* uniformly. Deliberately no robots.txt entry alongside
  // this: a Disallow would stop crawlers from ever fetching the page and
  // seeing this header, which actually hides the noindex from them.
  if (/^\/(?:api\/)?share\//.test(request.nextUrl.pathname)) {
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
  }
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
