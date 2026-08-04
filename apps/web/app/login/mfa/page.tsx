import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getT } from "@/lib/i18n/server";
import { sanitizeAppPath } from "@/lib/auth/safe-path";
import { decodeTokenClaims } from "@/lib/auth/mfa-stepup";
import { isMissingTable } from "@/lib/webauthn/server";
import { signOutAction } from "@/app/actions/auth";
import { MfaFactorPicker } from "./MfaFactorPicker";

export const dynamic = "force-dynamic";

export default async function MfaChallengePage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string; force?: string }>;
}) {
  // No `error` parameter is read here, deliberately. Nothing in the app
  // has ever set one, and rendering an arbitrary query string as a banner
  // on the two-factor screen is a free phishing surface: "Two-factor is
  // temporarily disabled, click here" is exactly the sentence people
  // believe on this page.
  const { next: rawNext = "/trees", force } = await searchParams;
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
  //
  // Security keys are not in that list at all (0056 — hosted Supabase
  // refuses to enrol them), so they are counted separately, straight from
  // our own table under the caller's own RLS.
  const [
    { data: factorList, error: factorError },
    { data: credentialRows, error: credentialError },
  ] = await Promise.all([
    db.auth.mfa.listFactors(),
    db.from("webauthn_credentials").select("id"),
  ]);

  // The typed buckets hold verified factors only, but filter anyway: an
  // unverified draft here would render a challenge that can never pass.
  const verified = (factorList?.all ?? []).filter((f) => f.status === "verified");
  const totp = verified.find((f) => f.factor_type === "totp") ?? null;

  // Table missing means 0056 has not been applied yet — that is "this
  // account has no keys", not a failed lookup. Treating it as an error
  // would put every user on the amber dead-end screen during a deploy.
  const credentialTableMissing = isMissingTable(credentialError);
  const hasKeys = !credentialTableMissing && (credentialRows?.length ?? 0) > 0;
  const lookupFailed =
    !!factorError || (!!credentialError && !credentialTableMissing);

  const canChallenge = !!totp || hasKeys;
  const hasAnyVerified = verified.length > 0 || hasKeys;

  // A key-only account never reaches aal2 — GoTrue has never heard of its
  // factor — so the signed claim alone would say "not satisfied" forever
  // and this page would re-challenge a session that just verified. Ask
  // Postgres, which is the thing that actually knows.
  let alreadySatisfied = decodeTokenClaims(session.access_token)?.aal === "aal2";
  if (!alreadySatisfied && hasAnyVerified) {
    const { data: satisfied, error: satisfiedError } = await db.rpc("mfa_satisfied");
    alreadySatisfied = !satisfiedError && satisfied === true;
  }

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
  //   * A failed lookup is not "no factors". Dropping that error would
  //     make a GoTrue blip indistinguishable from an account with nothing
  //     enrolled, and produce the same loop.
  //
  //   * `force=1` means a caller has already decided this session must
  //     re-verify. Bouncing it hands control straight back to that
  //     caller, which sends it here again.
  if (!lookupFailed && force !== "1" && (alreadySatisfied || !hasAnyVerified)) {
    redirect(next);
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center p-6">
      <h1 className="mb-4 text-2xl font-semibold">{t("twoFactor")}</h1>

      {canChallenge ? (
        <MfaFactorPicker
          totpFactorId={totp?.id ?? null}
          hasKeys={hasKeys}
          next={next}
        />
      ) : (
        <>
          {/* Three genuinely different situations, and telling them apart
              matters because two of them are not the user's fault and one
              of them isn't even a problem. `force=1` deliberately
              suppresses the redirect above, so an account with nothing
              enrolled can land here — and being told to "ask the tree
              owner to reset it" about a factor that does not exist sends
              someone chasing a phantom. Give them the door instead. */}
          <p className="rounded border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            {lookupFailed
              ? t("mfaStepUpUnavailable")
              : !hasAnyVerified
                ? t("twoFactorNothingToVerify")
                : t("twoFactorNoUsableMethod")}
          </p>
          {!lookupFailed && !hasAnyVerified ? (
            <a
              href={next}
              className="mt-4 block rounded-md bg-neutral-900 px-3 py-2 text-center text-sm font-medium text-white transition-opacity hover:opacity-90"
            >
              {t("twoFactorContinue")}
            </a>
          ) : null}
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
