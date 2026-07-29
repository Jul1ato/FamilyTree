// Stable avatar URL builder — points at the app's authenticated avatar
// route (/api/avatars/{path}), which verifies tree membership per request
// and redirects to a short-lived signed storage URL. The person-avatars
// bucket is PRIVATE; never build /storage/v1/object/public/ URLs.
//
// Kept a pure function so normalizeTreePayload can precompute URLs once
// per payload instead of N times per render, and so URLs cached in the
// client's IndexedDB payload never expire (auth happens at fetch time).

export function avatarPublicUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  return `/api/avatars/${path}`;
}
