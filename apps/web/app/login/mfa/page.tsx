import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getT } from "@/lib/i18n/server";
import { sanitizeAppPath } from "@/lib/auth/safe-path";
import { decodeTokenClaims } from "@/lib/auth/mfa-stepup";
import { signOutAction } from "@/app/actions/auth";
import { MfaFactorPicker } from "./MfaFactorPicker";

export const dynamic = "force-dynamic";

export default async function MfaChallengePage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string; force?: string }>;
}) {
  const { next: rawNext = "/trees", error, force } = await searchParams;
  // Both redirect() calls below send the browser to `next` verbatim, so an
  // unsanitized value here is an open redirect on a page that exists to
  // ask for a 2FA code — the ideal shape for a phishing link. The value
  // was already sanitized on the POST side (mfaVerifyChallenge →
  // resolvePostAuthDestination); this closes the GET side. Same helper,
  // so the two paths agree on what a safe destination is.
  const next = sanitizeAppPath(rawNext);
  const t = await getT();

  const db = await createSupabaseServerClient();
  const {
    data: { session },
  } = await db.auth.getSession();
  if (!session) redirect(`/login?next=${encodeURIComponent(next)}`);

  // What can this account actually be challenged with? Asked FIRST, and
  // asked of the server: listFactors() round-trips /user, while
  // getAuthenticatorAssuranceLevel() answers from the copy of
  // user.factors inside the session cookie — a copy that auth-js only
  // rewrites on a token refresh.
  //
  // That difference was an infinite redirect loop. The pages that send
  // people here now ask Postgres whether a factor exists; this page used
  // to ask the cookie whether one exists. Enrol a key on your laptop and
  // your phone's still-open session has an empty factor list in its
  // cookie while the database says otherwise: /trees bounces to here,
  // here bounces back to /trees, forever — and /trees and /t/* skip the
  // session refresh that would have repaired it, so the loop is stable
  // until the access token expires.
  const { data: factorList, error: factorError } = await db.auth.mfa.listFactors();
  // The typed buckets hold verified factors only, but filter anyway: an
  // unverified draft here would render a challenge that can never pass.
  const verified = (factorList?.all ?? []).filter((f) => f.status === "verified");
  const totp = verified.find((f) => f.factor_type === "totp") ?? null;
  // Every key, not just the first: authenticate() scopes the assertion to
  // one factor id, so offering only one would lock out exactly the person
  // who followed the "add a backup key" nudge and then lost the first one.
  const webauthnKeys = verified
    .filter((f) => f.factor_type === "webauthn")
    .map((f, i) => ({
      id: f.id,
      label: f.friendly_name?.trim() || `${t("twoFactorTypeKey")} ${i + 1}`,
    }));

  const canChallenge = !!totp || webauthnKeys.length > 0;
  const hasAnyVerified = verified.length > 0;
  const alreadySatisfied =
    decodeTokenClaims(session.access_token)?.aal === "aal2";

  // Bounce back only when there is genuinely nothing for this page to do.
  // Getting this condition wrong is an infinite loop, twice over, because
  // the pages that send people here ask Postgres whether a factor exists
  // while this page decides whether to send them away again:
  //
  //   * `!canChallenge` alone is WRONG. An account whose only verified
  //     factor is a type this page can't render — a phone factor added
  //     from the Supabase dashboard — has nothing to show but is still
  //     unsatisfied, so the gate re-sends them the moment they arrive
  //     back. That one never expires: the app becomes permanently
  //     unreachable. The amber screen below (which carries a sign-out) is
  //     the answer, not a redirect.
  //
  //   * A failed factor lookup is not "no factors". Dropping that error
  //     would make a GoTrue blip indistinguishable from an account with
  //     nothing enrolled, and produce the same loop.
  //
  //   * `force=1` means a caller has already decided this session must
  //     re-verify. Bouncing it hands control straight back to that
  //     caller, which sends it here again.
  if (
    !factorError &&
    force !== "1" &&
    (alreadySatisfied || !hasAnyVerified)
  ) {
    redirect(next);
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center p-6">
      <h1 className="mb-4 text-2xl font-semibold">{t("twoFactor")}</h1>

      {error ? (
        <div className="mb-4 rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {error}
        </div>
      ) : null}

      {canChallenge ? (
        <MfaFactorPicker
          totpFactorId={totp?.id ?? null}
          webauthnKeys={webauthnKeys}
          next={next}
        />
      ) : (
        <>
          <p className="rounded border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            {factorError
              ? t("mfaStepUpUnavailable")
              : t("twoFactorNoUsableMethod")}
          </p>
          {/* The sign-out form normally lives inside the picker. This is
              the one screen a user can be genuinely stuck on, so it is
              the last place to leave them without a way off it. */}
          <form action={signOutAction} className="mt-6 text-center">
            <button
              type="submit"
              className="text-xs text-neutral-500 underline-offset-4 hover:underline"
            >
              {t("signOut")}
            </button>
          </form>
        </>
      )}
    </main>
  );
}
