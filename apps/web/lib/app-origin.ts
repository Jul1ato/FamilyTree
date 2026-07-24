import "server-only";
import { headers } from "next/headers";

/**
 * Public origin of the FamilyTree *app* (where /invite, /login, /t live).
 *
 * Marketing site stamboom.xyz does NOT serve those routes — the app is at
 * app.stamboom.xyz. Prefer the incoming request host so local/preview/prod
 * each mint correct links; fall back to NEXT_PUBLIC_SITE_URL; never emit
 * bare stamboom.xyz for app deep-links.
 */
export async function appOrigin(): Promise<string> {
  const h = await headers();
  const rawHost = (h.get("x-forwarded-host") ?? h.get("host") ?? "")
    .split(",")[0]
    ?.trim();
  const isLocal =
    !!rawHost &&
    (rawHost.startsWith("localhost") || rawHost.startsWith("127.0.0.1"));
  const proto =
    h.get("x-forwarded-proto")?.split(",")[0]?.trim() ??
    (isLocal ? "http" : "https");

  const fromRequest = rawHost ? `${proto}://${rawHost}` : "";
  const fromEnv = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") ?? "";

  return normalizeAppOrigin(fromRequest || fromEnv || "http://localhost:3000");
}

/** Rewrite marketing apex → app subdomain for invite/auth deep links. */
export function normalizeAppOrigin(origin: string): string {
  try {
    const u = new URL(origin);
    if (u.hostname === "stamboom.xyz" || u.hostname === "www.stamboom.xyz") {
      u.hostname = "app.stamboom.xyz";
    }
    return u.origin;
  } catch {
    return origin.replace(/\/$/, "");
  }
}
