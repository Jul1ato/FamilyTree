"use client";

import { useRef } from "react";
import { useFormStatus } from "react-dom";
import { useT } from "@/lib/i18n/context";
import { TurnstileWidget } from "@/app/login/TurnstileWidget";

function SubmitButton() {
  const t = useT();
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      aria-busy={pending}
      aria-disabled={pending}
      className="mt-2 inline-flex items-center justify-center gap-2 rounded bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800 disabled:cursor-not-allowed disabled:bg-neutral-300"
    >
      {pending ? (
        <>
          <span
            className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-white/30 border-t-white"
            aria-hidden
          />
          {t("sending")}
        </>
      ) : (
        t("sendResetLink")
      )}
    </button>
  );
}

export function ForgotPasswordForm({
  action,
  next,
  defaultEmail,
}: {
  action: (formData: FormData) => void | Promise<void>;
  next: string;
  defaultEmail?: string;
}) {
  const t = useT();
  const submittingRef = useRef(false);

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    // Guard double-clicks / Enter-spam before useFormStatus flips pending
    // (each submit would trigger a second recovery email via the Auth Hook).
    if (submittingRef.current) {
      e.preventDefault();
      return;
    }
    submittingRef.current = true;
  }

  return (
    <form action={action} onSubmit={onSubmit} className="flex flex-col gap-3">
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
      <TurnstileWidget />
      <SubmitButton />
    </form>
  );
}
