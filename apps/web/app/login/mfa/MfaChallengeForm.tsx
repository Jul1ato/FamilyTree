"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useT } from "@/lib/i18n/context";
import { mfaVerifyChallenge } from "@/app/account/mfa-actions";

type Props = {
  factorId: string;
  next: string;
  /** Offered only when the account also has a security key enrolled. */
  onUseKey?: () => void;
};

export function MfaChallengeForm({ factorId, next, onUseKey }: Props) {
  const t = useT();
  const router = useRouter();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit() {
    if (code.length !== 6 || pending) return;
    setError(null);
    startTransition(async () => {
      const result = await mfaVerifyChallenge(factorId, code, next);
      if (result.ok) {
        const dest = result.redirectTo ?? next;
        // A destination under /api is not a page: the router would issue
        // an RSC fetch for it, get a PDF back, and throw — after the
        // server had already decrypted the file for a response nobody
        // sees. A real navigation is what the user asked for anyway; they
        // arrived here from a new tab that was showing their document.
        if (dest.startsWith("/api/")) {
          window.location.assign(dest);
          return;
        }
        router.replace(dest);
        router.refresh();
      } else {
        setError(result.message);
      }
    });
  }

  return (
    <>
      <label className="block">
        <span className="mb-1 block text-xs text-neutral-700">
          {t("verificationCode")}
        </span>
        <input
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          autoFocus
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, ""))}
          onKeyDown={(e) => {
            if (e.key === "Enter") submit();
          }}
          placeholder="000000"
          className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-center font-mono text-2xl tracking-widest outline-none focus:border-neutral-400 focus:ring-2 focus:ring-neutral-200"
        />
      </label>
      <button
        type="button"
        onClick={submit}
        disabled={code.length !== 6 || pending}
        className="mt-3 w-full rounded-md bg-neutral-900 px-3 py-2 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
      >
        {pending ? t("saving") : t("verifyAndContinue")}
      </button>
      {error ? <p className="mt-2 text-xs text-red-700">{error}</p> : null}
      {onUseKey ? (
        <button
          type="button"
          onClick={onUseKey}
          disabled={pending}
          className="mt-3 w-full text-center text-xs text-neutral-500 underline-offset-4 hover:underline disabled:opacity-50"
        >
          {t("twoFactorUseKeyInstead")}
        </button>
      ) : null}
    </>
  );
}
