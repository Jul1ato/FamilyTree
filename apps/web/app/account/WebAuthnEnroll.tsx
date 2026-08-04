"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import {
  WebAuthnAbortService,
  WebAuthnError,
  browserSupportsWebAuthn,
  startRegistration,
} from "@simplewebauthn/browser";
import { useT } from "@/lib/i18n/context";
import {
  webauthnFinishRegistration,
  webauthnStartRegistration,
} from "./webauthn-actions";

// Enrolling a security key is the one MFA flow that cannot happen on the
// server: navigator.credentials.create() only exists in the browser, and
// the credential is bound to this origin by the browser itself (that is
// what makes a key phishing-resistant — a lookalike domain gets nothing).
//
// So the ceremony runs here, bracketed by two server actions: one that
// decides whether an enrollment may start and issues the challenge, one
// that verifies the signed result and stores the credential. Neither the
// challenge nor the credential passes through anything the browser can
// choose for itself.

type Props = {
  onDone: (message: string) => void;
  onCancel: () => void;
  /** Lets the parent render the shared "Verify 2FA →" link. */
  onNeedsReverify?: (redirectTo: string) => void;
  /** Re-read the factor list without dismissing this panel. */
  onRefresh: () => void;
};

export function WebAuthnEnroll({
  onDone,
  onCancel,
  onNeedsReverify,
  onRefresh,
}: Props) {
  const t = useT();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ceremony, setCeremony] = useState(false);
  const [pending, startTransition] = useTransition();
  // A ref, not the `busy` render value: key repeat on Enter fires the
  // handler several times before React re-renders, and each extra call
  // spends a rate-limit token and starts another ceremony — which then
  // surfaces as "you cancelled".
  const inFlight = useRef(false);
  const gone = useRef(false);

  const busy = pending || ceremony;

  // Leaving mid-ceremony (cancel, navigation) must take the browser's
  // credential prompt with it, or the OS dialog outlives the component
  // and a late success resolves against a screen that is gone.
  useEffect(() => {
    // Reset on mount, not just set on unmount. StrictMode (on in dev)
    // mounts, runs the cleanup, and mounts again on the SAME instance —
    // so a ref that is only ever set to true stays true forever, and
    // every ceremony silently discards its own result after the user has
    // already touched the key. That failure is invisible: no error, a
    // button stuck on "registering", and nothing saved.
    gone.current = false;
    return () => {
      gone.current = true;
      WebAuthnAbortService.cancelCeremony();
    };
  }, []);

  function register() {
    if (inFlight.current || busy) return;
    setError(null);

    if (!browserSupportsWebAuthn()) {
      setError(t("twoFactorKeyUnsupported"));
      return;
    }

    inFlight.current = true;
    startTransition(async () => {
      try {
        const prepared = await webauthnStartRegistration(name);
        if (!prepared.ok) {
          setError(prepared.message);
          if (prepared.redirectTo) onNeedsReverify?.(prepared.redirectTo);
          return;
        }

        setCeremony(true);
        const response = await startRegistration({
          optionsJSON: prepared.optionsJSON,
        });
        if (gone.current) return;

        const recorded = await webauthnFinishRegistration(
          prepared.challengeId,
          response,
          prepared.friendlyName
        );
        if (!recorded.ok) {
          setError(recorded.message);
          // The verification may have failed after the key was already
          // written; refresh either way so the list on screen is the
          // list in the database.
          onRefresh();
          return;
        }
        onDone(t("twoFactorKeyEnrolledOk"));
      } catch (err) {
        // Deliberately not err.message: for the commonest case — the user
        // closing the browser prompt — it is Chrome's raw English "The
        // operation either timed out or was not allowed… https://www.w3.
        // org/TR/webauthn-2/…", which is not something to show a
        // relative. The real text goes to the console for debugging.
        console.warn("[webauthn] enroll failed", err);
        if (gone.current) return;
        if (err instanceof WebAuthnError) {
          if (err.code === "ERROR_CEREMONY_ABORTED") return;
          // The authenticator recognised itself in excludeCredentials.
          // "You already added this key" is actionable; "something went
          // wrong, check it's plugged in" sends people hunting for a
          // hardware fault that isn't there.
          if (err.code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED") {
            setError(t("twoFactorKeyDuplicate"));
            return;
          }
        }
        setError(t("twoFactorKeyEnrollFailed"));
      } finally {
        if (!gone.current) setCeremony(false);
        inFlight.current = false;
      }
    });
  }

  return (
    <div className="space-y-3 rounded-md border border-neutral-200 bg-neutral-50/60 p-3">
      <p className="text-xs text-neutral-600">{t("twoFactorKeyHelp")}</p>
      <label className="block">
        <span className="mb-1 block text-xs text-neutral-700">
          {t("twoFactorKeyName")}
        </span>
        <input
          type="text"
          value={name}
          maxLength={60}
          autoFocus
          disabled={busy}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") register();
          }}
          placeholder={t("twoFactorKeyNamePlaceholder")}
          className="w-full rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-sm outline-none focus:border-neutral-400 focus:ring-2 focus:ring-neutral-200 disabled:opacity-60"
        />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={register}
          disabled={busy}
          className="rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? t("twoFactorKeyRegistering") : t("twoFactorKeyRegisterNow")}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={busy}
          className="rounded-md border border-neutral-200 bg-white px-3 py-1.5 text-sm text-neutral-700 hover:bg-neutral-50 disabled:opacity-50"
        >
          {t("cancel")}
        </button>
      </div>
      {error ? <p className="text-xs text-red-700">{error}</p> : null}
    </div>
  );
}
