"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useT } from "@/lib/i18n/context";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { mfaCompleteWebauthnLogin } from "@/app/account/mfa-actions";

export type WebauthnKey = { id: string; label: string };

type Props = {
  keys: WebauthnKey[];
  next: string;
  /** Rendered under the button so the user can fall back to their app. */
  onUseTotp?: () => void;
};

export function WebAuthnChallenge({
  keys,
  next,
  onUseTotp,
}: Props) {
  const t = useT();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [ceremony, setCeremony] = useState(false);
  const [pending, startTransition] = useTransition();
  const inFlight = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  // Which key's ceremony is running, so the spinner lands on the button
  // the user actually pressed rather than always on the first one.
  const [activeKey, setActiveKey] = useState<string | null>(null);

  const busy = pending || ceremony;

  // If this unmounts mid-prompt — the user switched to the code form, or
  // navigated — cancel the ceremony. Otherwise the OS dialog stays up over
  // the new screen and a late success would navigate them away from the
  // page they deliberately switched to.
  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  function verify(factorId: string) {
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
    setActiveKey(factorId);
    startTransition(async () => {
      try {
        setCeremony(true);
        const db = createSupabaseBrowserClient();
        const controller = new AbortController();
        abortRef.current = controller;
        // challenge + navigator.credentials.get() + verify. The new AAL2
        // session is written to the same cookies the server reads, so the
        // action below already sees an elevated session.
        const { error: authError } = await db.auth.mfa.webauthn.authenticate({
          factorId,
          webauthn: { signal: controller.signal },
        });
        if (authError) {
          // Same reasoning as the enrollment side: the SDK's message is
          // the browser's raw English string, and cancelling by unmount
          // must not flash an error on the way out.
          console.warn("[webauthn] assertion failed", authError);
          if (!controller.signal.aborted) setError(t("twoFactorKeyFailed"));
          return;
        }

        const result = await mfaCompleteWebauthnLogin(next);
        if (!result.ok) {
          setError(result.message);
          return;
        }
        const dest = result.redirectTo;
        // Same reasoning as the TOTP form: an /api destination is a file,
        // not a page — let the browser navigate to it rather than having
        // the router fetch it as RSC.
        if (dest.startsWith("/api/")) {
          window.location.assign(dest);
          return;
        }
        router.replace(dest);
        router.refresh();
      } catch (err) {
        console.warn("[webauthn] assertion threw", err);
        setError(t("twoFactorKeyFailed"));
      } finally {
        setCeremony(false);
        setActiveKey(null);
        inFlight.current = false;
        abortRef.current = null;
      }
    });
  }

  return (
    <div>
      {/* One button per enrolled key. With a single key this reads as the
          plain "Use your security key" it always was; with a backup key
          it is the difference between recovering and being locked out,
          because authenticate() scopes the assertion to one factor id. */}
      {keys.map((key, i) => (
        <button
          key={key.id}
          type="button"
          onClick={() => verify(key.id)}
          disabled={busy}
          autoFocus={i === 0}
          className={[
            "w-full rounded-md px-3 py-2 text-sm font-medium transition-opacity hover:opacity-90 disabled:opacity-50",
            i === 0
              ? "bg-neutral-900 text-white"
              : "mt-2 border border-neutral-300 bg-white text-neutral-800",
          ].join(" ")}
        >
          {busy && activeKey === key.id
            ? t("twoFactorKeyRegistering")
            : keys.length === 1
              ? t("twoFactorUseKey")
              : key.label}
        </button>
      ))}
      {error ? <p className="mt-2 text-xs text-red-700">{error}</p> : null}
      {onUseTotp ? (
        <button
          type="button"
          onClick={onUseTotp}
          disabled={busy}
          className="mt-3 w-full text-center text-xs text-neutral-500 underline-offset-4 hover:underline disabled:opacity-50"
        >
          {t("twoFactorUseAppInstead")}
        </button>
      ) : null}
    </div>
  );
}
