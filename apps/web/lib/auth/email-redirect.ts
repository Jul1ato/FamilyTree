import "server-only";
import { appOrigin, normalizeAppOrigin } from "@/lib/app-origin";

/**
 * Absolute URL for Supabase email / OAuth `redirectTo`.
 * Always targets the app host (never marketing stamboom.xyz) and
 * routes through /auth/callback so the PKCE code is exchanged.
 */
export async function authCallbackRedirect(nextPath: string): Promise<string> {
  const origin = await appOrigin();
  const next = nextPath.startsWith("/") ? nextPath : `/${nextPath}`;
  return `${origin}/auth/callback?next=${encodeURIComponent(next)}`;
}

/**
 * Rewrite a Supabase `redirect_to` before embedding it in an auth email.
 * Dashboard Site URL is often the marketing apex; without this, verify
 * dumps users on https://stamboom.xyz/?code=… with no password-reset UI.
 */
export function sanitizeAuthRedirectTo(
  redirectTo: string,
  emailActionType: string
): string {
  let u: URL;
  try {
    u = new URL(redirectTo);
  } catch {
    return redirectTo;
  }

  const normalized = normalizeAppOrigin(u.origin);
  const out = new URL(u.pathname + u.search + u.hash, normalized);

  // Site-URL fallback is usually "/" — send through the app callback.
  if (out.pathname === "/" || out.pathname === "") {
    out.pathname = "/auth/callback";
    if (emailActionType === "recovery" && !out.searchParams.get("next")) {
      out.searchParams.set("next", "/auth/reset");
    }
  }

  return out.toString();
}
