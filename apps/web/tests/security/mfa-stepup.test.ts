import { describe, it, expect } from "vitest";
import { requireMfaStepUp, decodeTokenClaims } from "@/lib/auth/mfa-stepup";
import type { SupabaseClient } from "@supabase/supabase-js";

type Method = { method: string; timestamp: number };

/**
 * A signed access token's payload — the gate reads `aal`/`amr` from here
 * AFTER getUser() has validated the token, so the tests mint tokens the
 * same way: real base64url, arbitrary payload.
 */
function token(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) =>
    Buffer.from(JSON.stringify(o))
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
  return `${b64({ alg: "HS256", typ: "JWT" })}.${b64(payload)}.sig`;
}

type Options = {
  aal?: string;
  amr?: Array<Method | string> | unknown;
  /** What the SERVER says about this account's factors. */
  factors?: Array<{ id: string; status: string; factor_type?: string }>;
  /** getUser() rejects the token — a forged or expired cookie. */
  userError?: boolean;
  noSession?: boolean;
  /** A token that isn't a JWT at all. */
  rawToken?: string;
};

/**
 * Stand-in for the bits of the Supabase client the gate touches. Note
 * what it models: getSession() is LOCAL (cookie, attacker-writable) while
 * getUser() is a round trip that validates the token — which is the whole
 * reason the gate reads factors from the latter.
 */
function client(opts: Options | null = {}): SupabaseClient {
  opts = opts ?? {};
  const accessToken =
    opts.rawToken ??
    token({ aal: opts.aal ?? "aal1", amr: opts.amr ?? [] });
  return {
    auth: {
      getSession: async () => ({
        data: { session: opts.noSession ? null : { access_token: accessToken } },
        error: null,
      }),
      getUser: async () =>
        opts.userError
          ? { data: { user: null }, error: new Error("invalid JWT") }
          : {
              data: { user: { id: "u1", factors: opts.factors ?? [] } },
              error: null,
            },
    },
  } as unknown as SupabaseClient;
}

const verifiedFactor = (type = "totp") => [
  { id: "f1", status: "verified", factor_type: type },
];

const nowS = () => Math.floor(Date.now() / 1000);

describe("requireMfaStepUp — 2FA is optional", () => {
  it("lets an account with no enrolled factor through", async () => {
    // nextLevel stays 'aal1' when there is no verified factor.
    const result = await requireMfaStepUp(client({ aal: "aal1", factors: [] }));
    expect(result.ok).toBe(true);
  });

  it("lets an account with no factor through even for destructive actions", async () => {
    const result = await requireMfaStepUp(client({ aal: "aal1", factors: [] }), {
      fresh: true,
    });
    expect(result.ok).toBe(true);
  });
});

describe("requireMfaStepUp — enforced once a factor exists", () => {
  it("blocks when a factor exists but the session is still aal1", async () => {
    const result = await requireMfaStepUp(
      client({ aal: "aal1", factors: verifiedFactor() })
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBe("mfa_verify");
      expect(result.reason).toBe("aal2_required");
    }
  });

  it("allows a satisfied aal2 session", async () => {
    const result = await requireMfaStepUp(
      client({ aal: "aal2", factors: verifiedFactor() })
    );
    expect(result.ok).toBe(true);
  });
});

describe("requireMfaStepUp — freshness accepts every real second factor", () => {
  // The bug this guards against: the filter used to be
  // `m.method === "totp"`, so anyone whose only factor was a security key
  // could never satisfy `fresh` and was permanently locked out of every
  // destructive action.
  const recent = (method: string) =>
    client({
      aal: "aal2",
      amr: [{ method, timestamp: nowS() - 60 }],
      factors: verifiedFactor(),
    });

  for (const method of ["totp", "mfa/totp", "mfa/phone", "mfa/webauthn"]) {
    it(`accepts a recent "${method}" verification`, async () => {
      const result = await requireMfaStepUp(recent(method), { fresh: true });
      expect(result.ok).toBe(true);
    });
  }

  it("rejects a verification older than the 15-minute window", async () => {
    const result = await requireMfaStepUp(
      client({
        aal: "aal2",
        amr: [{ method: "mfa/webauthn", timestamp: nowS() - 20 * 60 }],
        factors: verifiedFactor("webauthn"),
      }),
      { fresh: true }
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("stale");
  });

  it("takes the most recent second factor, not the first listed", async () => {
    const result = await requireMfaStepUp(
      client({
        aal: "aal2",
        amr: [
          { method: "mfa/totp", timestamp: nowS() - 60 * 60 },
          { method: "mfa/webauthn", timestamp: nowS() - 30 },
        ],
        factors: verifiedFactor(),
      }),
      { fresh: true }
    );
    expect(result.ok).toBe(true);
  });

  it("rejects when aal2 was reached without any second factor recorded", async () => {
    const result = await requireMfaStepUp(
      client({
        aal: "aal2",
        amr: [{ method: "password", timestamp: nowS() }],
        factors: verifiedFactor(),
      }),
      { fresh: true }
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("stale");
  });

  it("does not count a password or magic link as a second factor", async () => {
    for (const method of ["password", "otp", "oauth", "email/signup", "recovery"]) {
      const result = await requireMfaStepUp(
        client({
          aal: "aal2",
          amr: [{ method, timestamp: nowS() }],
          factors: verifiedFactor(),
        }),
        { fresh: true }
      );
      expect(result.ok, method).toBe(false);
    }
  });

  it("does not apply the freshness rule to non-destructive actions", async () => {
    const result = await requireMfaStepUp(
      client({
        aal: "aal2",
        amr: [{ method: "totp", timestamp: nowS() - 20 * 60 }],
        factors: verifiedFactor(),
      })
    );
    expect(result.ok).toBe(true);
  });
});

describe("requireMfaStepUp — malformed AMR payloads", () => {
  it("treats a string-form entry as stale rather than throwing", async () => {
    const result = await requireMfaStepUp(
      client({
        aal: "aal2",
        amr: ["mfa/webauthn"],
        factors: verifiedFactor(),
      }),
      { fresh: true }
    );
    expect(result.ok).toBe(false);
    // A string carries no timestamp we can trust — fail explicitly, with
    // somewhere to go, instead of silently reading as "verified at 0".
    if (!result.ok) {
      expect(result.reason).toBe("stale");
      expect(result.redirectTo).toBeTruthy();
    }
  });

  it("survives entries with no method, no timestamp, or the wrong types", async () => {
    const result = await requireMfaStepUp(
      client({
        aal: "aal2",
        amr: [
          {} as unknown as Method,
          { method: 42, timestamp: "now" } as unknown as Method,
          null as unknown as Method,
          { method: "mfa/totp" } as unknown as Method,
        ],
        factors: verifiedFactor(),
      }),
      { fresh: true }
    );
    expect(result.ok).toBe(false);
  });

  it("treats a missing AMR list as stale, not as verified", async () => {
    const result = await requireMfaStepUp(
      client({ aal: "aal2", factors: verifiedFactor() }),
      { fresh: true }
    );
    expect(result.ok).toBe(false);
  });

  it("survives an amr claim that isn't an array", async () => {
    const result = await requireMfaStepUp(
      client({ aal: "aal2", amr: "mfa/totp", factors: verifiedFactor() }),
      { fresh: true }
    );
    expect(result.ok).toBe(false);
  });
});

describe("requireMfaStepUp — the way out", () => {
  const stale = () =>
    client({
      aal: "aal2",
      amr: [{ method: "mfa/totp", timestamp: nowS() - 60 * 60 }],
      factors: verifiedFactor(),
    });

  it("points a stale session at a forced re-challenge that returns to `next`", async () => {
    const result = await requireMfaStepUp(stale(), {
      fresh: true,
      next: "/t/abc/members",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.redirectTo).toBe(
        "/login/mfa?force=1&next=%2Ft%2Fabc%2Fmembers"
      );
    }
  });

  it("defaults to /trees when no destination was given", async () => {
    const result = await requireMfaStepUp(stale(), { fresh: true });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.redirectTo).toBe("/login/mfa?force=1&next=%2Ftrees");
    }
  });

  // The redirect is rendered as a link in the UI, so an unsanitized
  // `next` here would be an open redirect delivered through an error
  // message — on a page whose whole job is asking for a 2FA code.
  it("refuses off-site destinations", async () => {
    for (const evil of [
      "https://evil.example/steal",
      "//evil.example/steal",
      "javascript:alert(1)",
      "  https://evil.example",
    ]) {
      const result = await requireMfaStepUp(stale(), { fresh: true, next: evil });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.redirectTo, evil).toBe("/login/mfa?force=1&next=%2Ftrees");
      }
    }
  });

  it("gives an un-elevated session the same way out", async () => {
    const result = await requireMfaStepUp(
      client({ aal: "aal1", factors: verifiedFactor() }),
      { next: "/account" }
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("aal2_required");
      expect(result.redirectTo).toBe("/login/mfa?force=1&next=%2Faccount");
    }
  });
});

describe("requireMfaStepUp — failure handling", () => {
  it("fails closed when the server rejects the token", async () => {
    const result = await requireMfaStepUp(client({ userError: true }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("lookup_failed");
  });

  it("offers no re-verify link when the lookup itself failed", async () => {
    // Sending someone to a challenge whose result we can't read would
    // just loop them.
    const result = await requireMfaStepUp(client({ userError: true }), {
      next: "/account",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.redirectTo).toBeUndefined();
  });

  it("fails closed when there is no session at all", async () => {
    const result = await requireMfaStepUp(client({ noSession: true }));
    expect(result.ok).toBe(false);
  });

  it("treats an unparseable access token as aal1", async () => {
    // The token was accepted by getUser(), so the account is real — but
    // if we cannot read the claims we cannot see a second factor either.
    const result = await requireMfaStepUp(
      client({ rawToken: "not-a-jwt", factors: verifiedFactor() })
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("aal2_required");
  });

  it("always carries a non-empty message", async () => {
    const results = [
      await requireMfaStepUp(client({ userError: true })),
      await requireMfaStepUp(client({ aal: "aal1", factors: verifiedFactor() })),
      await requireMfaStepUp(client({ aal: "aal2", factors: verifiedFactor() }), {
        fresh: true,
      }),
    ];
    for (const result of results) {
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.message.length).toBeGreaterThan(0);
    }
  });
});

// ─── The reason this gate stopped asking the cookie ──────────────────

describe("requireMfaStepUp — the factor list comes from the server", () => {
  // getAuthenticatorAssuranceLevel() derives "does this account have a
  // factor" from session.user.factors, which lives in the same cookie an
  // attacker with a stolen session already holds. Editing it to [] used
  // to make every gate return ok. These pin the fix: the decision follows
  // getUser(), not the cookie.
  it("blocks an aal1 session that the server says has a factor", async () => {
    const result = await requireMfaStepUp(
      client({ aal: "aal1", factors: verifiedFactor("webauthn") }),
      { fresh: true }
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("aal2_required");
  });

  it("does not let an unverified draft factor gate the account", async () => {
    const result = await requireMfaStepUp(
      client({ aal: "aal1", factors: [{ id: "d1", status: "unverified" }] })
    );
    expect(result.ok).toBe(true);
  });

  // This assertion is the inverse of what round 3 pinned here, and the
  // reversal is the point: an AAL2 session with no verified factor is
  // exactly what removing your last factor produces (unenroll doesn't
  // re-issue the session, and GoTrue keeps `aal`). Treating it as
  // "must still prove freshness" made every gated action permanently
  // stale for the rest of that session, with a re-verify link that had
  // nothing to challenge — a redirect loop on the medical-document route.
  it("passes an aal2 session whose last factor was just removed", async () => {
    const result = await requireMfaStepUp(
      client({ aal: "aal2", factors: [], amr: [] }),
      { fresh: true }
    );
    expect(result.ok).toBe(true);
  });

  it("passes it for non-fresh gates too", async () => {
    const result = await requireMfaStepUp(
      client({ aal: "aal2", factors: [], amr: [] })
    );
    expect(result.ok).toBe(true);
  });
});

describe("decodeTokenClaims", () => {
  it("reads a well-formed payload", () => {
    expect(decodeTokenClaims(token({ aal: "aal2" }))?.aal).toBe("aal2");
  });

  it("never throws, whatever it is handed", () => {
    for (const junk of [
      "",
      "notajwt",
      "a.b",
      "a.!!!.c",
      "a." + Buffer.from("[1,2,3]").toString("base64url") + ".c",
      "a." + Buffer.from("not json").toString("base64url") + ".c",
    ]) {
      expect(() => decodeTokenClaims(junk)).not.toThrow();
      expect(decodeTokenClaims(junk)).toBeNull();
    }
  });
});

describe("requireMfaStepUp — a failed lookup must not become a redirect loop", () => {
  // Callers decide from `redirectTo`: a failure that carries one has
  // somewhere useful to send the user, and a failure that doesn't must
  // not become a redirect. `lookup_failed` is the second kind — a
  // transient GoTrue error is not a reason to send someone to a
  // challenge whose result we cannot evaluate. `reason` is for logs and
  // for tests like this one, not for control flow.
  it("distinguishes lookup_failed from aal2_required", async () => {
    const failed = await requireMfaStepUp(client({ userError: true }), {
      next: "/t/abc",
    });
    const required = await requireMfaStepUp(
      client({ aal: "aal1", factors: verifiedFactor() }),
      { next: "/t/abc" }
    );
    expect(failed.ok).toBe(false);
    expect(required.ok).toBe(false);
    if (!failed.ok && !required.ok) {
      expect(failed.reason).toBe("lookup_failed");
      expect(failed.redirectTo).toBeUndefined();
      expect(required.reason).toBe("aal2_required");
      expect(required.redirectTo).toBeTruthy();
    }
  });
});

describe("requireMfaStepUp — freshness is bounded on both sides", () => {
  // A one-sided `age > FRESH_WINDOW` check passes forever for a timestamp
  // in the future. That is not hypothetical: GoTrue clock skew forward,
  // or amr switching to milliseconds, would silently disable the
  // 15-minute rule on every destructive action and on medical documents.
  it("rejects a timestamp far in the future", async () => {
    const result = await requireMfaStepUp(
      client({
        aal: "aal2",
        amr: [{ method: "mfa/totp", timestamp: nowS() + 60 * 60 }],
        factors: verifiedFactor(),
      }),
      { fresh: true }
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("stale");
  });

  it("rejects a millisecond-scale timestamp", async () => {
    const result = await requireMfaStepUp(
      client({
        aal: "aal2",
        amr: [{ method: "mfa/totp", timestamp: Date.now() }],
        factors: verifiedFactor(),
      }),
      { fresh: true }
    );
    expect(result.ok).toBe(false);
  });

  it("tolerates a small clock difference", async () => {
    // Servers drift by seconds; that must not force a re-verify.
    const result = await requireMfaStepUp(
      client({
        aal: "aal2",
        amr: [{ method: "mfa/totp", timestamp: nowS() + 30 }],
        factors: verifiedFactor(),
      }),
      { fresh: true }
    );
    expect(result.ok).toBe(true);
  });
});
