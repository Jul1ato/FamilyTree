/**
 * Only allow same-origin relative paths (no open redirects).
 *
 * Deliberately NOT in a `server-only` module: the same rule has to hold
 * on the client, where ResetPasswordForm and the MFA challenge forms
 * navigate to a `next` they were handed. Four hand-rolled copies of this
 * check used to exist, which is how the hole below survived.
 *
 * Spelling the rules out by hand is exactly how it went wrong:
 * `/\evil.example` starts with a single "/", contains no "://", and is
 * not "//" — so a startsWith/includes check passes it. Browsers and the
 * WHATWG URL parser both treat a backslash as a slash for http(s), so it
 * resolves to `https://evil.example/`. That matters most on the page
 * this feeds: `/login/mfa?next=…` is the "Verify 2FA →" link now shown
 * on every blocked action, so a real-domain link that lands the victim
 * on a lookalike, exactly where they expect to type a code, is the
 * ideal phishing shape.
 *
 * So the deciding test is: resolve it against a throwaway origin and
 * insist it stayed there. Anything that escapes — absolute URL,
 * protocol-relative, backslash, embedded tab/newline the parser strips —
 * fails that regardless of how it was spelled.
 */
export function sanitizeAppPath(path: string, fallback = "/trees"): string {
  const trimmed = (path ?? "").trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return fallback;

  const PROBE = "https://sanitize.invalid";
  try {
    const resolved = new URL(trimmed, PROBE);
    if (resolved.origin !== PROBE) return fallback;
    // Re-serialize rather than echoing the input: the parser has already
    // normalized backslashes and stripped tab/newline, and the caller
    // hands this straight to redirect() or an href.
    const out = `${resolved.pathname}${resolved.search}${resolved.hash}`;

    // Then check the OUTPUT, not just the input — because resolving can
    // manufacture an escape the input didn't have. `/..//evil.example`
    // is same-origin against the probe (the leading `..` is discarded),
    // but it normalizes to the pathname `//evil.example`, and the caller
    // resolves THAT against the real origin, landing on evil.example.
    // Same for `/.//`, `/a/../..//`, `/..\evil`. So the deciding test is
    // applied to the value actually handed back, exactly the way a
    // caller will use it. Idempotent by construction: a string that
    // survives this re-resolves to itself.
    if (out.startsWith("//")) return fallback;
    if (new URL(out, PROBE).origin !== PROBE) return fallback;
    return out;
  } catch {
    return fallback;
  }
}
