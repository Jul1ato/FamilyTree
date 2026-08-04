"use client";

import { useState, useTransition } from "react";
import { useT } from "@/lib/i18n/context";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth/password-policy";
import { sanitizeAppPath } from "@/lib/auth/safe-path";
import { applyResetPassword } from "./actions";

/** Same-origin rule as everywhere else, plus one page-specific tweak. */
function resetDestination(path: string): string {
  const safe = sanitizeAppPath(path);
  // Don't bounce back into the reset form after a successful change.
  if (safe === "/auth/reset" || safe.startsWith("/auth/reset?")) {
    return "/trees";
  }
  return safe;
}

export function ResetPasswordForm({ next }: { next: string }) {
  const t = useT();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const mismatch = confirm.length > 0 && confirm !== password;
  const canSubmit =
    password.length >= MIN_PASSWORD_LENGTH && confirm === password && !pending;

  function submit() {
    if (!canSubmit) return;
    setError(null);
    startTransition(async () => {
      const result = await applyResetPassword(password, next);
      if (result.ok) {
        // Hard navigation after password update — soft router.replace can
        // leave the client with a stale RSC/auth state and surface as a
        // generic "Application error: a client-side exception…".
        window.location.assign(resetDestination(next));
        return;
      }
      if (result.redirectTo) {
        // 2FA stands between them and the new password. A hard navigation
        // for the same reason as the success path: the challenge page
        // will re-issue the session, and it sends them back here.
        window.location.assign(result.redirectTo);
        return;
      }
      setError(result.message);
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <label className="flex flex-col gap-1 text-sm">
        {t("newPassword")}
        <div className="relative">
          <input
            type={showPw ? "text" : "password"}
            autoComplete="new-password"
            minLength={MIN_PASSWORD_LENGTH}
            autoFocus
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full rounded border border-neutral-300 bg-white px-3 py-2 pr-16 outline-none focus:border-neutral-600"
          />
          <button
            type="button"
            tabIndex={-1}
            onClick={() => setShowPw((s) => !s)}
            aria-label={showPw ? t("hidePassword") : t("showPassword")}
            className="absolute inset-y-0 right-0 px-3 text-xs text-neutral-500 hover:text-neutral-700"
          >
            {showPw ? t("hidePassword") : t("showPassword")}
          </button>
        </div>
      </label>
      <label className="flex flex-col gap-1 text-sm">
        {t("confirmNewPassword")}
        <div className="relative">
          <input
            type={showConfirm ? "text" : "password"}
            autoComplete="off"
            data-1p-ignore
            data-lpignore="true"
            data-bwignore
            data-form-type="other"
            minLength={MIN_PASSWORD_LENGTH}
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") submit();
            }}
            aria-invalid={mismatch}
            className={[
              "w-full rounded border bg-white px-3 py-2 pr-16 outline-none",
              mismatch
                ? "border-red-400 focus:border-red-500"
                : "border-neutral-300 focus:border-neutral-600",
            ].join(" ")}
          />
          <button
            type="button"
            tabIndex={-1}
            onClick={() => setShowConfirm((s) => !s)}
            aria-label={showConfirm ? t("hidePassword") : t("showPassword")}
            className="absolute inset-y-0 right-0 px-3 text-xs text-neutral-500 hover:text-neutral-700"
          >
            {showConfirm ? t("hidePassword") : t("showPassword")}
          </button>
        </div>
        {mismatch ? (
          <span className="text-xs text-red-700">
            {t("passwordsDontMatch")}
          </span>
        ) : null}
      </label>
      <button
        type="button"
        onClick={submit}
        disabled={!canSubmit}
        className="mt-2 rounded bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {pending ? t("saving") : t("setNewPassword")}
      </button>
      {error ? <p className="mt-2 text-xs text-red-700">{error}</p> : null}
    </div>
  );
}
