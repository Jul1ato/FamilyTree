"use client";

import { useFormStatus } from "react-dom";
import { useT } from "@/lib/i18n/context";

export function SendResetSubmitButton() {
  const t = useT();
  const { pending } = useFormStatus();

  return (
    <button
      type="submit"
      disabled={pending}
      aria-busy={pending}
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
