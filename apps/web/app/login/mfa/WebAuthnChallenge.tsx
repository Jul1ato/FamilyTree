"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  WebAuthnAbortService,
  WebAuthnError,
  browserSupportsWebAuthn,
  startAuthentication,
} from "@simplewebauthn/browser";
import { useT } from "@/lib/i18n/context";
import {
  webauthnFinishAuthentication,
  webauthnStartAuthentication,
} from "@/app/account/webauthn-actions";

type Props = {
  next: string;
  /** Rendered under the button so the user can fall back to their app. */
  onUseTotp?: () => void;
};

/**
 * One button, whatever the account holds.
 *
 * The old native-factor version needed a button per key, because
 * Supabase's authenticate() was scoped to a single factor id. Here the
 * server offers every credential in one allowCredentials list and the
 * authenticator picks the one it actually has — which is both simpler on
 * screen and the difference between recovering and being locked out when
 * the key in your pocket is the backup.
 */
export function WebAuthnChallenge({ next, onUseTotp }: Props) {
  const t = useT();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [ceremony, setCeremony] = useState(false);
  const [pending, startTransition] = useTransition();
  const inFlight = useRef(false);
  const gone = useRef(false);

  const busy = pending || ceremony;

  // If this unmounts mid-prompt — the user switched to the code form, or
  // navigated — cancel the ceremony. Otherwise the OS dialog stays up over
  // the new screen and a late success would navigate them away from the
  // page they deliberately switched to.
  useEffect(() => {
    // Reset on mount: StrictMode mounts, cleans up, and mounts again on
    // the same instance, so a write-once ref would stay true for the life
    // of the page and make every challenge discard its own result after
    // the key was touched. Silent, and only in dev — which is exactly
    // where this feature is meant to be testable.
    gone.current = false;
    return () => {
      gone.current = true;
      WebAuthnAbortService.cancelCeremony();
    };
  }, []);

  function verify() {
    if (inFlight.current || busy) return;
    setError(null);

    if (!browserSupportsWebAuthn()) {
      setError(t("twoFactorKeyUnsupported"));
      return;
    }

    inFlight.current = true;
    startTransition(async () => {
      try {
        const started = await webauthnStartAuthentication();
        if (!started.ok) {
          setError(started.message);
          return;
        }

        setCeremony(true);
        const response = await startAuthentication({
          optionsJSON: started.optionsJSON,
        });
        if (gone.current) return;

        const result = await webauthnFinishAuthentication(
          started.challengeId,
          response,
          next
        );
        if (!result.ok) {
          setError(result.message);
          return;
        }
        // Same reasoning as the TOTP form: an /api destination is a file,
        // not a page — let the browser navigate to it rather than having
        // the router fetch it as RSC.
        if (result.redirectTo.startsWith("/api/")) {
          window.location.assign(result.redirectTo);
          return;
        }
        router.replace(result.redirectTo);
        router.refresh();
      } catch (err) {
        // The SDK's message is the browser's raw English string, and
        // cancelling by unmount must not flash an error on the way out.
        console.warn("[webauthn] assertion failed", err);
        if (gone.current) return;
        if (err instanceof WebAuthnError && err.code === "ERROR_CEREMONY_ABORTED") {
          return;
        }
        setError(t("twoFactorKeyFailed"));
      } finally {
        if (!gone.current) setCeremony(false);
        inFlight.current = false;
      }
    });
  }

  return (
    <div>
      <button
        type="button"
        onClick={verify}
        disabled={busy}
        autoFocus
        className="w-full rounded-md bg-neutral-900 px-3 py-2 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
      >
        {busy ? t("twoFactorKeyRegistering") : t("twoFactorUseKey")}
      </button>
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
