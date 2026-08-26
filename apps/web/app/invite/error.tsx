"use client";

import { useT } from "@/lib/i18n/context";

// Unlike app/t/[treeId]/error.tsx, this segment does NOT auto-reload: an
// invite accept is a single-use, non-idempotent mutation, and a blind
// reload here could resubmit a request against a code that a first
// attempt already consumed. Show the manual retry instead.

export default function InviteError({
  error: _error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useT();

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-start justify-center gap-3 p-6">
      <h2 className="text-lg font-semibold text-neutral-900">
        {t("treeErrorTitle")}
      </h2>
      <p className="text-sm text-neutral-600">{t("treeErrorBody")}</p>
      <button
        type="button"
        onClick={reset}
        className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800"
      >
        {t("treeErrorRetry")}
      </button>
    </main>
  );
}
