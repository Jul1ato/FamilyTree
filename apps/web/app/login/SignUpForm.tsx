"use client";

import { useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { useT } from "@/lib/i18n/context";
import { TurnstileWidget } from "./TurnstileWidget";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth/password-policy";

function SubmitButton() {
  const t = useT();
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      aria-disabled={pending}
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
  action: (formData: FormData) => void | Promise<void>;
  next: string;
  defaultEmail?: string;
}) {
  const t = useT();
  const formRef = useRef<HTMLFormElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null);
  const submittingRef = useRef(false);
  const [showPw, setShowPw] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [mismatch, setMismatch] = useState(false);
  const [tooShort, setTooShort] = useState(false);

  function readPasswords() {
    const password = passwordRef.current?.value ?? "";
    const confirm = confirmRef.current?.value ?? "";
    return { password, confirm };
  }

  function validateFields() {
    const { password, confirm } = readPasswords();
    const short = password.length > 0 && password.length < MIN_PASSWORD_LENGTH;
    const miss = confirm.length > 0 && password !== confirm;
    setTooShort(short);
    setMismatch(miss);
    return password.length >= MIN_PASSWORD_LENGTH && password === confirm;
  }

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    // Re-read from the DOM at submit time. Password managers often rewrite
    // field values on click without updating React controlled state — that
    // used to flip the mismatch warning and block submit with stale values.
    if (!validateFields()) {
      e.preventDefault();
      return;
    }
    // Guard double-clicks / Enter-spam before useFormStatus flips to pending
    // (each submit would trigger a second confirmation email).
    if (submittingRef.current) {
      e.preventDefault();
      return;
    }
    submittingRef.current = true;
  }

  return (
    <form
      ref={formRef}
      action={action}
      onSubmit={onSubmit}
      className="flex flex-col gap-3"
      // Discourage managers from treating this as a "generate & replace on
      // submit" save form for an existing account.
      autoComplete="on"
    >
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
            ref={passwordRef}
            type={showPw ? "text" : "password"}
            name="password"
            required
            minLength={MIN_PASSWORD_LENGTH}
            autoComplete="new-password"
            // Uncontrolled — the browser / password manager owns the value.
            onInput={validateFields}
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
        {tooShort ? (
          <span className="text-xs text-neutral-500">{t("signupPasswordTooShort")}</span>
        ) : null}
      </label>
      <label className="flex flex-col gap-1 text-sm">
        {t("confirmPasswordLabel")}
        <div className="relative">
          <input
            ref={confirmRef}
            type={showConfirm ? "text" : "password"}
            name="confirmPassword"
            required
            minLength={MIN_PASSWORD_LENGTH}
            // Confirm must not get a *second* generated password from managers.
            autoComplete="off"
            data-1p-ignore
            data-lpignore="true"
            data-bwignore
            data-form-type="other"
            onInput={validateFields}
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
          <span className="text-xs text-red-600">{t("passwordsDontMatch")}</span>
        ) : (
          <span className="text-xs text-neutral-500">{t("signupConfirmPasswordHint")}</span>
        )}
      </label>
      <TurnstileWidget />
      <SubmitButton />
    </form>
  );
}
