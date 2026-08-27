// Heals Supabase's transient auth/data clock skew.
//
// Right after a session refresh, the freshly minted access token's `iat`
// can sit a few seconds AHEAD of the clock on the instance validating
// the request, which then 401s with "JWT issued at future". The token is
// perfectly valid — real time just hasn't caught up with it yet — so the
// user sees "Uw bomen: (leeg)" plus a red banner, waits a bit, reloads,
// and everything works. Nothing we mint ourselves is involved (the app
// signs no JWTs); both clocks are Supabase's, so the only honest fix on
// our side is to absorb the window.
//
// Retrying is safe for every verb: a request rejected at the JWT gate
// was never executed, so re-sending an INSERT cannot double-apply it.
// The only body type that can't be replayed is a ReadableStream, which
// supabase-js never sends (it serializes to strings) — skipped anyway,
// belt and braces.

const RETRIES = 2;
const RETRY_DELAY_MS = 1500;
const SKEW_MESSAGE = /issued at future|issued in the future/i;

export const skewRetryFetch: typeof fetch = async (input, init) => {
  let res = await fetch(input, init);
  if (res.status !== 401) return res;
  if (init?.body instanceof ReadableStream) return res;

  for (let attempt = 0; attempt < RETRIES; attempt++) {
    // Read the verdict off a clone so the caller still gets an
    // untouched body if this turns out to be an ordinary 401.
    let text: string;
    try {
      text = await res.clone().text();
    } catch {
      return res;
    }
    if (!SKEW_MESSAGE.test(text)) return res;

    await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
    res = await fetch(input, init);
    if (res.status !== 401) return res;
  }
  return res;
};
