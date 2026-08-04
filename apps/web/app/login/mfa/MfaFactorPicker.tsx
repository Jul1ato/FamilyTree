"use client";

import { useState } from "react";
import { useT } from "@/lib/i18n/context";
import { signOutAction } from "@/app/actions/auth";
import { MfaChallengeForm } from "./MfaChallengeForm";
import { WebAuthnChallenge } from "./WebAuthnChallenge";

type Props = {
  totpFactorId: string | null;
  /** Whether this account holds any security key at all. The server
   *  offers all of them in one ceremony, so the count doesn't matter. */
  hasKeys: boolean;
  next: string;
};

/**
 * Which second factor the user proves at sign-in. A security key wins by
 * default when there is one — it is one touch instead of typing a code,
 * and it is the phishing-resistant option — with the authenticator app
 * always one click away, because the key is the thing you can leave at
 * home.
 */
export function MfaFactorPicker({ totpFactorId, hasKeys, next }: Props) {
  const t = useT();
  const [mode, setMode] = useState<"webauthn" | "totp">(
    hasKeys ? "webauthn" : "totp"
  );
  const showKey = mode === "webauthn" && hasKeys;

  return (
    <>
      <p className="mb-4 text-sm text-neutral-600">
        {showKey ? t("twoFactorKeyPrompt") : t("twoFactorPromptHelp")}
      </p>

      {showKey ? (
        <WebAuthnChallenge
          next={next}
          onUseTotp={totpFactorId ? () => setMode("totp") : undefined}
        />
      ) : null}

      {!showKey && totpFactorId ? (
        <MfaChallengeForm
          factorId={totpFactorId}
          next={next}
          onUseKey={hasKeys ? () => setMode("webauthn") : undefined}
        />
      ) : null}

      {/* Unreachable: the page only mounts this when at least one
          challengeable factor exists, and the toggle to "webauthn" is
          only wired when there are keys. Kept as a visible, honest
          fallback rather than rendering nothing at all. */}
      {!showKey && !totpFactorId ? (
        <p className="text-sm text-red-700">{t("twoFactorNoUsableMethod")}</p>
      ) : null}

      <form action={signOutAction} className="mt-6 text-center">
        <button
          type="submit"
          className="text-xs text-neutral-500 underline-offset-4 hover:underline"
        >
          {t("signOut")}
        </button>
      </form>
    </>
  );
}
