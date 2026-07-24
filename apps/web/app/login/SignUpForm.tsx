"use client";

import { useState } from "react";
import { useFormStatus } from "react-dom";
import { useT } from "@/lib/i18n/context";

function SubmitButton({ canSubmit }: { canSubmit: boolean }) {
  const t = useT();
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={!canSubmit || pending}
      className="mt-2 rounded bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800 disabled:cursor-not-allowed disabled:bg-neutral-300"
    >
      {pending ? t("creatingAccount") : t("createAccount")}
    </button>
  );
}

export function SignUpForm({
  action,
  next,
  defaultEmail,
}: {
  action: (formData: FormData) => void;
  next: string;
  defaultEmail?: string;
}) {
  const t = useT();
  const [showPw, setShowPw] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");

  // Only show the mismatch hint once the user has started typing a
  // confirmation — avoids shouting at them mid-keystroke in the
  // password field.
  const mismatch = confirm.length > 0 && password !== confirm;
  const tooShort = password.length > 0 && password.length < 6;
  const needsConfirm = password.length >= 6 && confirm.length === 0;
  const canSubmit = password.length >= 6 && password === confirm;

  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="next" value={next} />
      <label className="flex flex-col gap-1 text-sm">
        {t("emailLabel")}
        <input
          type="email"
          name="email"
          required
          autoComplete="email"
          defaultValue={defaultEmail ?? ""}
          className="rounded border border-neutral-300 bg-white px-3 py-2 outline-none focus:border-neutral-600"
        />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        {t("passwordLabel")}
        <div className="relative">
          <input
            type={showPw ? "text" : "password"}
            name="password"
            required
            minLength={6}
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full rounded border border-neutral-300 bg-white px-3 py-2 pr-16 outline-none focus:border-neutral-600"
          />
          <button
            type="button"
            onClick={() => setShowPw((s) => !s)}
            aria-label={showPw ? t("hidePassword") : t("showPassword")}
            className="absolute inset-y-0 right-0 px-3 text-xs text-neutral-500 hover:text-neutral-700"
          >
            {showPw ? t("hidePassword") : t("showPassword")}
          </button>
        </div>
        {tooShort ? (
          <span className="text-xs text-neutral-500">{t("signupPasswordTooShort")}</span>
        ) : null}
      </label>
      <label className="flex flex-col gap-1 text-sm">
        {t("confirmPasswordLabel")}
        <div className="relative">
          <input
            type={showConfirm ? "text" : "password"}
            required
            minLength={6}
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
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
            onClick={() => setShowConfirm((s) => !s)}
            aria-label={showConfirm ? t("hidePassword") : t("showPassword")}
            className="absolute inset-y-0 right-0 px-3 text-xs text-neutral-500 hover:text-neutral-700"
          >
            {showConfirm ? t("hidePassword") : t("showPassword")}
          </button>
        </div>
        {mismatch ? (
          <span className="text-xs text-red-600">{t("passwordsDontMatch")}</span>
        ) : needsConfirm ? (
          <span className="text-xs text-neutral-500">{t("signupConfirmPasswordHint")}</span>
        ) : null}
      </label>
      <SubmitButton canSubmit={canSubmit} />
    </form>
  );
}
