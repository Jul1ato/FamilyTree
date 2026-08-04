// Shapes shared by the MFA server actions and the account UI.
//
// Deliberately free of `server-only` and of any import that pulls it in:
// the account page is a client component and needs `MfaFactor` to render
// the list. Types alone, no behaviour.

/**
 * `supabase` — a native GoTrue factor (TOTP today).
 * `local`    — a WebAuthn credential in our own table (0056), because
 *              hosted Supabase refuses to enable webauthn factors.
 *
 * The account page shows one merged list, and the policy helpers
 * (last-factor, cap) must see both kinds or they will happily let you
 * remove the only thing protecting the account.
 */
export type MfaFactorSource = "supabase" | "local";

export type MfaFactorType = "totp" | "phone" | "webauthn";

export type MfaFactor = {
  id: string;
  factorType: MfaFactorType;
  status: "verified" | "unverified";
  friendlyName: string | null;
  createdAt: string;
  source: MfaFactorSource;
};
