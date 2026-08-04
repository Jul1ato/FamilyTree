"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useT } from "@/lib/i18n/context";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import {
  mfaPrepareWebauthnEnrollment,
  mfaRecordWebauthnEnrolled,
} from "./mfa-actions";

// Enrolling a security key is the one MFA flow that cannot happen on the
// server: navigator.credentials.create() only exists in the browser, and
// the credential is bound to this origin by the browser itself (that is
// what makes a key phishing-resistant — a lookalike domain gets nothing).
//
// So the ceremony runs here, on the same cookie-backed session the server
// reads, bracketed by two server actions: one that decides whether an
// enrollment may start at all, one that records what landed.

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
  // spends a rate-limit token, creates another draft factor, and aborts
  // the previous ceremony — which then surfaces as "you cancelled".
  const inFlight = useRef(false);
  const abortRef = useRef<AbortController | null>(null);

  const busy = pending || ceremony;

  // Leaving mid-ceremony (cancel, navigation) must take the browser's
  // credential prompt with it, or the OS dialog outlives the component
  // and a late success resolves against a screen that is gone.
  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  function register() {
    if (inFlight.current || busy) return;
    setError(null);

    if (
      typeof window === "undefined" ||
      typeof window.PublicKeyCredential === "undefined"
    ) {
      setError(t("twoFactorKeyUnsupported"));
      return;
    }

    inFlight.current = true;
    startTransition(async () => {
      try {
        const prepared = await mfaPrepareWebauthnEnrollment(name);
        if (!prepared.ok) {
          setError(prepared.message);
          if (prepared.redirectTo) onNeedsReverify?.(prepared.redirectTo);
          return;
        }

        setCeremony(true);
        const db = createSupabaseBrowserClient();
        // register() = enroll + challenge + navigator.credentials.create()
        // + verify, in one call. rpId/rpOrigins are deliberately not passed:
        // they default to this page's hostname and origin, which is exactly
        // what we want and the only thing the browser would accept anyway.
        // The signal lets the cleanup above cancel a prompt in flight.
        const controller = new AbortController();
        abortRef.current = controller;
        const { error: registerError } = await db.auth.mfa.webauthn.register({
          friendlyName: prepared.friendlyName,
          webauthn: { signal: controller.signal },
        });
        if (registerError) {
          // Deliberately NOT registerError.message: auth-js always fills
          // that in, and for the commonest case — the user closing the
          // browser prompt — it is Chrome's raw English "The operation
          // either timed out or was not allowed… https://www.w3.org/TR/
          // webauthn-2/…", which is not something to show a relative.
          // The real text goes to the console for debugging.
          console.warn("[webauthn] enroll failed", registerError);
          if (controller.signal.aborted) return;
          // GoTrue answers "MFA enroll is disabled for WebAuthn" (422)
          // when the platform has the factor switched off — which, as of
          // 2026-08-04, is every hosted Supabase project: the Management
          // API refuses to enable it with "Enabling of MFA with WebAuthn
          // not currently supported". It fails BEFORE the browser is ever
          // asked for the key, so the generic message ("check the key is
          // plugged in") sends people hunting for a hardware fault that
          // isn't there.
          const platformSaysNo = /disabled for webauthn/i.test(
            registerError.message ?? ""
          );
          setError(
            platformSaysNo
              ? t("twoFactorKeyNotAvailable")
              : t("twoFactorKeyEnrollFailed")
          );
          return;
        }

        // The server resolves which factor this was, by the name it
        // generated in the prepare step — nothing here has to dig it out
        // of the verify response.
        const recorded = await mfaRecordWebauthnEnrolled(prepared.friendlyName);
        if (!recorded.ok) {
          // The ceremony succeeded — the key EXISTS. Only the audit step
          // failed. Refresh anyway, or the account page keeps showing the
          // old list and the user's retry mints a duplicate "… (2)".
          setError(recorded.message);
          onRefresh();
          return;
        }
        onDone(t("twoFactorKeyEnrolledOk"));
      } catch (err) {
        console.warn("[webauthn] enroll threw", err);
        setError(t("twoFactorKeyEnrollFailed"));
      } finally {
        setCeremony(false);
        inFlight.current = false;
        abortRef.current = null;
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
