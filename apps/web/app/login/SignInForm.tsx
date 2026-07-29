"use client";

import { useState } from "react";
import Link from "next/link";
import { useFormStatus } from "react-dom";
import { useT } from "@/lib/i18n/context";
import { TurnstileWidget } from "./TurnstileWidget";

function SubmitButton() {
  const t = useT();
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="mt-2 rounded bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800 disabled:cursor-not-allowed disabled:bg-neutral-300"
    >
      {pending ? t("signingIn") : t("signIn")}
    </button>
  );
}

export function SignInForm({
  action,
  next,
}: {
  action: (formData: FormData) => void;
  next: string;
}) {
  const t = useT();
  const [show, setShow] = useState(false);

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
          className="rounded border border-neutral-300 bg-white px-3 py-2 outline-none focus:border-neutral-600"
        />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <div className="flex items-center justify-between">
          <span>{t("passwordLabel")}</span>
          <Link
            href={`/login/forgot?next=${encodeURIComponent(next)}`}
            className="text-xs text-neutral-500 underline-offset-4 hover:text-neutral-900 hover:underline"
          >
            {t("forgotPassword")}
          </Link>
        </div>
        <div className="relative">
          <input
            type={show ? "text" : "password"}
            name="password"
            required
            minLength={6}
            autoComplete="current-password"
            className="w-full rounded border border-neutral-300 bg-white px-3 py-2 pr-16 outline-none focus:border-neutral-600"
          />
          <button
            type="button"
            onClick={() => setShow((s) => !s)}
            aria-label={show ? t("hidePassword") : t("showPassword")}
            className="absolute inset-y-0 right-0 px-3 text-xs text-neutral-500 hover:text-neutral-700"
          >
            {show ? t("hidePassword") : t("showPassword")}
          </button>
        </div>
      </label>
      <TurnstileWidget />
      <SubmitButton />
    </form>
  );
}
