import "server-only";
import { NextResponse } from "next/server";

// Same-origin enforcement for the custom JSON API routes.
//
// Session cookies are SameSite=Lax, which already blocks cross-site
// cookie-bearing POST/PATCH from a plain form. This adds an explicit
// server-side check so a browser quirk or a future SameSite=None change
// can't silently open a CSRF hole — cheaper than token plumbing and
// sufficient given JSON-only bodies.
//
// Fails closed on same-origin-looking requests only: a request with
// neither header (server-to-server, curl) has no ambient cookies to
// abuse, so it is allowed through to the route's own auth check.

const MAX_BODY_BYTES = 64 * 1024;

/** @returns a 403 response when the request is cross-site, else null. */
export function rejectCrossSite(req: Request): NextResponse | null {
  const secFetchSite = req.headers.get("sec-fetch-site");
  if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
    return NextResponse.json({ ok: false, error: "cross_site" }, { status: 403 });
  }

  const origin = req.headers.get("origin");
  if (origin) {
    const host = req.headers.get("host");
    let originHost: string | null = null;
    try {
      originHost = new URL(origin).host;
    } catch {
      return NextResponse.json({ ok: false, error: "bad_origin" }, { status: 403 });
    }
    if (!host || originHost !== host) {
      return NextResponse.json({ ok: false, error: "cross_site" }, { status: 403 });
    }
  }

  return null;
}

/** @returns a 413 response when the declared body exceeds the cap, else null. */
export function rejectOversizedBody(
  req: Request,
  maxBytes = MAX_BODY_BYTES
): NextResponse | null {
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > maxBytes) {
    return NextResponse.json({ ok: false, error: "body_too_large" }, { status: 413 });
  }
  return null;
}

/**
 * Reads the body as JSON, enforcing the size cap even when
 * Content-Length is absent or lies (chunked uploads).
 */
export async function readJsonCapped<T>(
  req: Request,
  maxBytes = MAX_BODY_BYTES
): Promise<{ ok: true; data: T } | { ok: false; response: NextResponse }> {
  const oversized = rejectOversizedBody(req, maxBytes);
  if (oversized) return { ok: false, response: oversized };

  const text = await req.text();
  if (text.length > maxBytes) {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, error: "body_too_large" },
        { status: 413 }
      ),
    };
  }

  try {
    return { ok: true, data: JSON.parse(text) as T };
  } catch {
    return {
      ok: false,
      response: NextResponse.json({ ok: false, error: "bad_json" }, { status: 400 }),
    };
  }
}
