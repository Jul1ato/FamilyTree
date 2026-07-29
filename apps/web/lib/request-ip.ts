import "server-only";

/**
 * Vercel appends the connecting peer's IP as the last entry of
 * x-forwarded-for and sets x-real-ip to that same value — everything to
 * the left of it in x-forwarded-for is client-supplied and spoofable.
 * Prefer x-real-ip; fall back to the rightmost x-forwarded-for hop.
 */
export function getClientIp(headers: Headers): string | null {
  const realIp = headers.get("x-real-ip");
  if (realIp) return realIp.trim();

  const forwardedFor = headers.get("x-forwarded-for");
  if (forwardedFor) {
    const hops = forwardedFor.split(",").map((h) => h.trim()).filter(Boolean);
    if (hops.length > 0) return hops[hops.length - 1];
  }

  return null;
}
