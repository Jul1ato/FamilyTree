import { describe, it, expect } from "vitest";
import { requireMfaStepUp } from "@/lib/auth/mfa-stepup";
import type { SupabaseClient } from "@supabase/supabase-js";

type Aal = {
  currentLevel: string;
  nextLevel: string;
  currentAuthenticationMethods?: Array<{ method: string; timestamp: number }>;
};

/** Minimal stand-in for the bits of the Supabase client the gate touches. */
function client(aal: Aal | null, error: unknown = null): SupabaseClient {
  return {
    auth: {
      mfa: {
        getAuthenticatorAssuranceLevel: async () => ({ data: aal, error }),
      },
    },
  } as unknown as SupabaseClient;
}

const nowS = () => Math.floor(Date.now() / 1000);

describe("requireMfaStepUp — 2FA is optional", () => {
  it("lets an account with no enrolled factor through", async () => {
    // nextLevel stays 'aal1' when there is no verified TOTP factor.
    const result = await requireMfaStepUp(
      client({ currentLevel: "aal1", nextLevel: "aal1" })
    );
    expect(result.ok).toBe(true);
  });

  it("lets an account with no factor through even for destructive actions", async () => {
    const result = await requireMfaStepUp(
      client({ currentLevel: "aal1", nextLevel: "aal1" }),
      { fresh: true }
    );
    expect(result.ok).toBe(true);
  });
});

describe("requireMfaStepUp — enforced once a factor exists", () => {
  it("blocks when a factor exists but the session is still aal1", async () => {
    const result = await requireMfaStepUp(
      client({ currentLevel: "aal1", nextLevel: "aal2" })
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toBe("mfa_verify");
  });

  it("allows a satisfied aal2 session", async () => {
    const result = await requireMfaStepUp(
      client({ currentLevel: "aal2", nextLevel: "aal2" })
    );
    expect(result.ok).toBe(true);
  });
});

describe("requireMfaStepUp — freshness for destructive actions", () => {
  it("allows a recent TOTP verification", async () => {
    const result = await requireMfaStepUp(
      client({
        currentLevel: "aal2",
        nextLevel: "aal2",
        currentAuthenticationMethods: [{ method: "totp", timestamp: nowS() - 60 }],
      }),
      { fresh: true }
    );
    expect(result.ok).toBe(true);
  });

  it("rejects a TOTP verification older than the 15-minute window", async () => {
    const result = await requireMfaStepUp(
      client({
        currentLevel: "aal2",
        nextLevel: "aal2",
        currentAuthenticationMethods: [
          { method: "totp", timestamp: nowS() - 20 * 60 },
        ],
      }),
      { fresh: true }
    );
    expect(result.ok).toBe(false);
  });

  it("rejects when aal2 was reached without any totp method recorded", async () => {
    const result = await requireMfaStepUp(
      client({
        currentLevel: "aal2",
        nextLevel: "aal2",
        currentAuthenticationMethods: [{ method: "password", timestamp: nowS() }],
      }),
      { fresh: true }
    );
    expect(result.ok).toBe(false);
  });

  it("does not apply the freshness rule to non-destructive actions", async () => {
    const result = await requireMfaStepUp(
      client({
        currentLevel: "aal2",
        nextLevel: "aal2",
        currentAuthenticationMethods: [
          { method: "totp", timestamp: nowS() - 20 * 60 },
        ],
      })
    );
    expect(result.ok).toBe(true);
  });
});

describe("requireMfaStepUp — failure handling", () => {
  it("fails closed when the AAL lookup errors", async () => {
    const result = await requireMfaStepUp(client(null, new Error("boom")));
    expect(result.ok).toBe(false);
  });
});
