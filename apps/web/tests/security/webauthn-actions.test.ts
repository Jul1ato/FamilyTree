import { describe, it, expect, vi, beforeEach } from "vitest";

// The WebAuthn ceremonies (0056). The cryptography belongs to
// @simplewebauthn and is not re-tested here; what IS tested is the
// orchestration around it, because that is where this feature can be
// broken without anything looking wrong:
//
//   * a challenge that can be redeemed twice, or redeemed for the wrong
//     ceremony, is a replay;
//   * a verification row written for a session id the client chose,
//     rather than the one in the validated token, is the whole gate;
//   * a counter that is never persisted turns off clone detection.

const SESSION_ID = "aaaaaaaa-0000-4000-8000-000000000001";
const OTHER_SESSION = "bbbbbbbb-0000-4000-8000-000000000002";
const USER_ID = "u1";

function token(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) =>
    Buffer.from(JSON.stringify(o))
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
  return `${b64({ alg: "HS256", typ: "JWT" })}.${b64(payload)}.sig`;
}

/** What the server currently believes about the caller. */
const state = {
  aal: "aal1",
  amr: [] as Array<{ method: string; timestamp: number }>,
  sessionId: SESSION_ID,
  nativeFactors: [] as Array<Record<string, unknown>>,
  gate: {
    has_custom_credential: false,
    session_verified_at: null as number | null,
    session_verified_method: null as string | null,
  },
  noUser: false,
};

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    auth: {
      getSession: async () => ({
        data: {
          session: state.noUser
            ? null
            : {
                access_token: token({
                  aal: state.aal,
                  amr: state.amr,
                  session_id: state.sessionId,
                }),
              },
        },
        error: null,
      }),
      getUser: async () =>
        state.noUser
          ? { data: { user: null }, error: new Error("no user") }
          : {
              data: {
                user: {
                  id: USER_ID,
                  email: "someone@example.com",
                  factors: state.nativeFactors,
                },
              },
              error: null,
            },
      mfa: {
        listFactors: async () => ({ data: { all: state.nativeFactors }, error: null }),
      },
    },
    rpc: async () => ({ data: state.gate, error: null }),
  }),
}));

vi.mock("@/lib/i18n/server", () => ({
  getTSafe: async () => (key: string) => key,
  getT: async () => (key: string) => key,
}));

const limits = { enroll: true, verify: true };
vi.mock("@/lib/ratelimit", () => ({
  mfaEnrollRateLimit: { limit: async () => ({ success: limits.enroll }) },
  mfaUnenrollRateLimit: { limit: async () => ({ success: true }) },
  mfaVerifyRateLimit: { limit: async () => ({ success: limits.verify }) },
  limitByIp: async () => ({ success: limits.verify }),
}));

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

const recordAuthEvent = vi.fn(async () => {});
vi.mock("@/lib/audit/auth-events", () => ({ recordAuthEvent }));

vi.mock("@/lib/auth/post-auth-destination", () => ({
  resolvePostAuthDestination: async (
    _db: unknown,
    _userId: string,
    next: string
  ) => next,
}));

type Cred = {
  id: string;
  credentialId: string;
  publicKey: string;
  signCount: number;
  transports: string[] | null;
  friendlyName: string | null;
  createdAt: string;
};
type InsertResult =
  | { ok: true; id: string }
  | { ok: false; reason: "duplicate" | "failed" };
type RegOutcome =
  | {
      ok: true;
      credentialId: string;
      publicKey: string;
      signCount: number;
      transports: string[] | null;
      aaguid: string | null;
      deviceType: string | null;
      backedUp: boolean | null;
    }
  | { ok: false; reason: string };
type AuthOutcome = { ok: true; newCounter: number } | { ok: false; reason: string };

const RP = { rpID: "localhost", expectedOrigin: "http://localhost:3000" };

// Signatures are spelled out rather than inferred: without them the mock
// return types narrow to whatever the first implementation returns, and a
// test that stubs a FAILURE stops compiling — which is exactly the half
// of the matrix worth testing.
const wa = {
  relyingParty: vi.fn(async () => RP),
  listCredentials: vi.fn(async (_userId: string): Promise<Cred[]> => []),
  insertCredential: vi.fn(
    async (_input: {
      userId: string;
      credentialId: string;
      publicKey: string;
      signCount: number;
      transports: string[] | null;
      friendlyName: string;
      aaguid: string | null;
      deviceType: string | null;
      backedUp: boolean | null;
    }): Promise<InsertResult> => ({ ok: true, id: "row1" })
  ),
  touchCredential: vi.fn(async (_rowId: string, _counter: number): Promise<void> => {}),
  deleteCredential: vi.fn(async (_userId: string, _rowId: string) => true),
  storeChallenge: vi.fn(
    async (_input: {
      userId: string;
      sessionId: string;
      kind: "register" | "authenticate";
      challenge: string;
    }): Promise<string | null> => "chal1"
  ),
  consumeChallenge: vi.fn(
    async (_input: {
      id: string;
      userId: string;
      sessionId: string;
      kind: "register" | "authenticate";
    }): Promise<string | null> => "the-challenge"
  ),
  recordSessionVerification: vi.fn(
    async (_input: {
      sessionId: string;
      userId: string;
      method: "webauthn" | "register";
    }): Promise<boolean> => true
  ),
  hasSessionVerification: vi.fn(
    async (_sessionId: string, _userId: string): Promise<boolean> => false
  ),
  deleteSessionVerification: vi.fn(
    async (_sessionId: string, _userId: string): Promise<void> => {}
  ),
  buildRegistrationOptions: vi.fn(async (_input: unknown) => ({
    options: { challenge: "the-challenge" },
    rp: RP,
  })),
  buildAuthenticationOptions: vi.fn(async (_creds: readonly Cred[]) => ({
    options: { challenge: "the-challenge" },
    rp: RP,
  })),
  verifyRegistration: vi.fn(
    async (_input: unknown): Promise<RegOutcome> => ({
      ok: true,
      credentialId: "cred-abc",
      publicKey: "pk",
      signCount: 7,
      transports: null,
      aaguid: null,
      deviceType: "singleDevice",
      backedUp: false,
    })
  ),
  verifyAuthentication: vi.fn(
    async (_input: unknown): Promise<AuthOutcome> => ({ ok: true, newCounter: 42 })
  ),
  isMissingTable: vi.fn(() => false),
};
vi.mock("@/lib/webauthn/server", () => wa);

const storedCredential: Cred = {
  id: "row1",
  credentialId: "cred-abc",
  publicKey: "pk",
  signCount: 7,
  transports: null,
  friendlyName: "YubiKey",
  createdAt: new Date().toISOString(),
};

/** An account holding an authenticator app, verified moments ago — the
 *  precondition a security key now requires. */
function withVerifiedApp() {
  state.nativeFactors = [
    { id: "f1", factor_type: "totp", status: "verified", created_at: "2026-01-01" },
  ];
  state.aal = "aal2";
  state.amr = [{ method: "mfa/totp", timestamp: Math.floor(Date.now() / 1000) - 30 }];
}

const registrationResponse = { id: "cred-abc" } as never;
const authenticationResponse = { id: "cred-abc" } as never;

beforeEach(() => {
  vi.clearAllMocks();
  state.aal = "aal1";
  state.amr = [];
  state.sessionId = SESSION_ID;
  state.nativeFactors = [];
  state.gate = {
    has_custom_credential: false,
    session_verified_at: null,
    session_verified_method: null,
  };
  state.noUser = false;
  limits.enroll = true;
  limits.verify = true;
  wa.listCredentials.mockResolvedValue([]);
  wa.consumeChallenge.mockResolvedValue("the-challenge");
  wa.storeChallenge.mockResolvedValue("chal1");
  wa.recordSessionVerification.mockResolvedValue(true);
  wa.hasSessionVerification.mockResolvedValue(false);
  wa.insertCredential.mockResolvedValue({ ok: true, id: "row1" });
  wa.verifyRegistration.mockResolvedValue({
    ok: true,
    credentialId: "cred-abc",
    publicKey: "pk",
    signCount: 7,
    transports: null,
    aaguid: null,
    deviceType: "singleDevice",
    backedUp: false,
  });
  wa.verifyAuthentication.mockResolvedValue({ ok: true, newCounter: 42 });
});

async function actions() {
  return import("@/app/account/webauthn-actions");
}

describe("enrolment", () => {
  it("binds the challenge to the session in the validated token", async () => {
    withVerifiedApp();
    const { webauthnStartRegistration } = await actions();
    const result = await webauthnStartRegistration("YubiKey");
    expect(result.ok).toBe(true);
    expect(wa.storeChallenge).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: USER_ID,
        sessionId: SESSION_ID,
        kind: "register",
      })
    );
  });

  it("refuses once the factor cap is reached, counting BOTH stores", async () => {
    // Five keys and no native factor still means five factors. Counting
    // only GoTrue's list here would let the cap be bypassed entirely.
    wa.listCredentials.mockResolvedValue(
      Array.from({ length: 5 }, (_, i) => ({
        ...storedCredential,
        id: `row${i}`,
        credentialId: `cred${i}`,
      }))
    );
    state.gate = {
      has_custom_credential: true,
      session_verified_at: Math.floor(Date.now() / 1000),
      session_verified_method: "webauthn",
    };
    const { webauthnStartRegistration } = await actions();
    const result = await webauthnStartRegistration("Another");
    expect(result.ok).toBe(false);
    expect(wa.storeChallenge).not.toHaveBeenCalled();
  });

  it("refuses a STALE session, even though it is still verified", async () => {
    // The two-step laundering route this closes: a stolen but stale
    // session enrols a key the attacker controls, authenticates with it
    // — a genuine ceremony, so a genuine 'webauthn' row — and every
    // fresh-gated action in the project reopens, including removing the
    // victim's real key via a service-role delete GoTrue cannot refuse.
    // Marking the enrolment 'register' only blocks doing it in ONE step.
    state.nativeFactors = [
      { id: "f1", factor_type: "totp", status: "verified", created_at: "2026-01-01" },
    ];
    state.gate = {
      has_custom_credential: true,
      session_verified_at: Math.floor(Date.now() / 1000) - 20 * 60,
      session_verified_method: "webauthn",
    };
    const { webauthnStartRegistration } = await actions();
    const result = await webauthnStartRegistration("attacker key");
    expect(result.ok).toBe(false);
    expect(wa.storeChallenge).not.toHaveBeenCalled();
  });

  it("allows a session that verified recently", async () => {
    state.nativeFactors = [
      { id: "f1", factor_type: "totp", status: "verified", created_at: "2026-01-01" },
    ];
    state.gate = {
      has_custom_credential: true,
      session_verified_at: Math.floor(Date.now() / 1000) - 60,
      session_verified_method: "webauthn",
    };
    const { webauthnStartRegistration } = await actions();
    expect((await webauthnStartRegistration("backup key")).ok).toBe(true);
  });

  it("refuses a key on an account with no authenticator app", async () => {
    // Supabase only refuses aal1 enrolment when it can SEE a verified
    // factor, and it cannot see ours. So a key-only account looks
    // factor-less to GoTrue, and a stolen session could enrol a TOTP
    // factor of its own straight against /auth/v1/factors, reach aal2,
    // and clear every gate without ever touching the key. Keeping one
    // native factor on the account is what makes GoTrue's own guard fire.
    state.nativeFactors = [];
    const { webauthnStartRegistration } = await actions();
    const result = await webauthnStartRegistration("first key");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toBe("twoFactorKeyNeedsApp");
    expect(wa.storeChallenge).not.toHaveBeenCalled();
  });

  it("allows the first key once an authenticator app exists", async () => {
    // And the ordering must not make the feature unreachable: with a
    // native factor present and nothing else, enrolment proceeds.
    withVerifiedApp();
    const { webauthnStartRegistration } = await actions();
    expect((await webauthnStartRegistration("first key")).ok).toBe(true);
  });

  it("refuses when the enrol limiter is spent", async () => {
    limits.enroll = false;
    const { webauthnStartRegistration } = await actions();
    expect((await webauthnStartRegistration("YubiKey")).ok).toBe(false);
    expect(wa.storeChallenge).not.toHaveBeenCalled();
  });

  it("redeems the challenge as a REGISTRATION, never as a login", async () => {
    withVerifiedApp();
    const { webauthnFinishRegistration } = await actions();
    await webauthnFinishRegistration("chal1", registrationResponse, "YubiKey");
    expect(wa.consumeChallenge).toHaveBeenCalledWith({
      id: "chal1",
      userId: USER_ID,
      sessionId: SESSION_ID,
      kind: "register",
    });
  });

  it("stores nothing when the challenge cannot be redeemed", async () => {
    // Already spent, expired, or issued to a different session.
    wa.consumeChallenge.mockResolvedValue(null);
    const { webauthnFinishRegistration } = await actions();
    const result = await webauthnFinishRegistration(
      "chal1",
      registrationResponse,
      "YubiKey"
    );
    expect(result.ok).toBe(false);
    expect(wa.verifyRegistration).not.toHaveBeenCalled();
    expect(wa.insertCredential).not.toHaveBeenCalled();
  });

  it("stores nothing when the signature does not verify", async () => {
    wa.verifyRegistration.mockResolvedValue({ ok: false, reason: "not_verified" });
    const { webauthnFinishRegistration } = await actions();
    const result = await webauthnFinishRegistration(
      "chal1",
      registrationResponse,
      "YubiKey"
    );
    expect(result.ok).toBe(false);
    expect(wa.insertCredential).not.toHaveBeenCalled();
    expect(wa.recordSessionVerification).not.toHaveBeenCalled();
  });

  it("marks the enrolling session 'register', never 'webauthn'", async () => {
    // 'webauthn' would count as FRESH, letting a stale session buy itself
    // fifteen minutes by enrolling a key it controls.
    withVerifiedApp();
    const { webauthnFinishRegistration } = await actions();
    const result = await webauthnFinishRegistration(
      "chal1",
      registrationResponse,
      "YubiKey"
    );
    expect(result.ok).toBe(true);
    expect(wa.recordSessionVerification).toHaveBeenCalledWith({
      sessionId: SESSION_ID,
      userId: USER_ID,
      method: "register",
    });
  });

  it("re-checks the authenticator-app rule when the ceremony comes back", async () => {
    // start* and finish* bracket a browser ceremony, and GoTrue's
    // unenroll endpoint is reachable directly — so the last native factor
    // can disappear in between. Storing the key anyway would create
    // exactly the key-with-nothing-behind-it state the rule prevents.
    state.nativeFactors = [];
    const { webauthnFinishRegistration } = await actions();
    const result = await webauthnFinishRegistration(
      "chal1",
      registrationResponse,
      "YubiKey"
    );
    expect(result.ok).toBe(false);
    expect(wa.insertCredential).not.toHaveBeenCalled();
    expect(wa.recordSessionVerification).not.toHaveBeenCalled();
  });

  it("reports a key that is already registered as such", async () => {
    withVerifiedApp();
    wa.insertCredential.mockResolvedValue({ ok: false, reason: "duplicate" });
    const { webauthnFinishRegistration } = await actions();
    const result = await webauthnFinishRegistration(
      "chal1",
      registrationResponse,
      "YubiKey"
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toBe("twoFactorKeyDuplicate");
  });

  it("bounds a tampered friendly name instead of storing it verbatim", async () => {
    // The name round-trips through the browser, so it comes back
    // untrusted. It only ever labels the caller's own key, but it is
    // written to the audit trail and rendered on the account page, so
    // control characters and unbounded length are re-stripped here
    // rather than taken on trust from the start* call that made it.
    withVerifiedApp();
    const { webauthnFinishRegistration } = await actions();
    await webauthnFinishRegistration(
      "chal1",
      registrationResponse,
      `\u001b[31mYubi\u0000Key ${"x".repeat(500)}`
    );
    const name = wa.insertCredential.mock.calls[0]?.[0].friendlyName as string;
    expect(name.length).toBeLessThanOrEqual(60);
    expect(name).not.toMatch(/[\u0000-\u001f\u007f]/);
    expect(name).toContain("Yubi");
  });
});

describe("challenge", () => {
  it("will not start a ceremony for an account with no keys", async () => {
    const { webauthnStartAuthentication } = await actions();
    const result = await webauthnStartAuthentication();
    expect(result.ok).toBe(false);
    expect(wa.storeChallenge).not.toHaveBeenCalled();
  });

  it("rate-limits challenge creation, not just verification", async () => {
    // Otherwise a signed-in password holder can mint challenge rows in a
    // loop until the daily purge.
    limits.verify = false;
    wa.listCredentials.mockResolvedValue([storedCredential]);
    const { webauthnStartAuthentication } = await actions();
    expect((await webauthnStartAuthentication()).ok).toBe(false);
    expect(wa.storeChallenge).not.toHaveBeenCalled();
  });

  it("redeems the challenge as an AUTHENTICATION, never as an enrolment", async () => {
    wa.listCredentials.mockResolvedValue([storedCredential]);
    const { webauthnFinishAuthentication } = await actions();
    await webauthnFinishAuthentication("chal1", authenticationResponse, "/trees");
    expect(wa.consumeChallenge).toHaveBeenCalledWith({
      id: "chal1",
      userId: USER_ID,
      sessionId: SESSION_ID,
      kind: "authenticate",
    });
  });

  it("verifies against a credential belonging to the caller only", async () => {
    // The assertion names a credential id; if it isn't in this account's
    // rows there is nothing to verify against and nothing is written.
    wa.listCredentials.mockResolvedValue([
      { ...storedCredential, credentialId: "someone-elses" },
    ]);
    const { webauthnFinishAuthentication } = await actions();
    const result = await webauthnFinishAuthentication(
      "chal1",
      authenticationResponse,
      "/trees"
    );
    expect(result.ok).toBe(false);
    expect(wa.verifyAuthentication).not.toHaveBeenCalled();
    expect(wa.recordSessionVerification).not.toHaveBeenCalled();
  });

  it("writes the verification against the TOKEN's session, not the client's", async () => {
    // The entire gate rests on this: the session id comes from a token
    // GoTrue validated, and is never an argument.
    state.sessionId = OTHER_SESSION;
    wa.listCredentials.mockResolvedValue([storedCredential]);
    const { webauthnFinishAuthentication } = await actions();
    const result = await webauthnFinishAuthentication(
      "chal1",
      authenticationResponse,
      "/trees"
    );
    expect(result.ok).toBe(true);
    expect(wa.recordSessionVerification).toHaveBeenCalledWith({
      sessionId: OTHER_SESSION,
      userId: USER_ID,
      method: "webauthn",
    });
  });

  it("persists the new counter so clone detection keeps working", async () => {
    wa.listCredentials.mockResolvedValue([storedCredential]);
    const { webauthnFinishAuthentication } = await actions();
    await webauthnFinishAuthentication("chal1", authenticationResponse, "/trees");
    expect(wa.touchCredential).toHaveBeenCalledWith("row1", 42);
  });

  it("audits a counter regression and grants nothing", async () => {
    wa.listCredentials.mockResolvedValue([storedCredential]);
    wa.verifyAuthentication.mockResolvedValue({
      ok: false,
      reason: "counter_regression",
    });
    const { webauthnFinishAuthentication } = await actions();
    const result = await webauthnFinishAuthentication(
      "chal1",
      authenticationResponse,
      "/trees"
    );
    expect(result.ok).toBe(false);
    expect(wa.recordSessionVerification).not.toHaveBeenCalled();
    expect(wa.touchCredential).not.toHaveBeenCalled();
    expect(recordAuthEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "mfa_challenge_failed",
        metadata: expect.objectContaining({ reason: "counter_regression" }),
      })
    );
  });

  it("fails the ceremony when the verification cannot be recorded", async () => {
    // Claiming success here would send the user to a page that asks them
    // to verify again, forever, with no way to tell why.
    wa.listCredentials.mockResolvedValue([storedCredential]);
    wa.recordSessionVerification.mockResolvedValue(false);
    const { webauthnFinishAuthentication } = await actions();
    const result = await webauthnFinishAuthentication(
      "chal1",
      authenticationResponse,
      "/trees"
    );
    expect(result.ok).toBe(false);
  });

  it("records a sign-in the first time, and not on a re-verify", async () => {
    wa.listCredentials.mockResolvedValue([storedCredential]);
    const { webauthnFinishAuthentication } = await actions();

    await webauthnFinishAuthentication("chal1", authenticationResponse, "/trees");
    expect(recordAuthEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "login_success",
        metadata: { via: "mfa_webauthn" },
      })
    );

    // force=1 on an already-verified session is a step-up, not a login.
    vi.clearAllMocks();
    wa.listCredentials.mockResolvedValue([storedCredential]);
    wa.consumeChallenge.mockResolvedValue("the-challenge");
    wa.recordSessionVerification.mockResolvedValue(true);
    wa.hasSessionVerification.mockResolvedValue(true);
    wa.verifyAuthentication.mockResolvedValue({ ok: true, newCounter: 43 });
    await webauthnFinishAuthentication("chal1", authenticationResponse, "/trees");
    expect(recordAuthEvent).not.toHaveBeenCalledWith(
      expect.objectContaining({ event: "login_success" })
    );
  });

  it("refuses every ceremony when there is no signed-in user", async () => {
    state.noUser = true;
    const a = await actions();
    expect((await a.webauthnStartRegistration("k")).ok).toBe(false);
    expect((await a.webauthnFinishRegistration("c", registrationResponse, "k")).ok).toBe(
      false
    );
    expect((await a.webauthnStartAuthentication()).ok).toBe(false);
    expect(
      (await a.webauthnFinishAuthentication("c", authenticationResponse, "/trees")).ok
    ).toBe(false);
    expect(wa.consumeChallenge).not.toHaveBeenCalled();
    expect(wa.storeChallenge).not.toHaveBeenCalled();
  });
});
