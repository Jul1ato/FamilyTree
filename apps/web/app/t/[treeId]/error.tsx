"use client";

import { useEffect } from "react";
import { useT } from "@/lib/i18n/context";

// Recovers from rare client crashes after mutations that soft-refresh
// the RSC tree (layout redirect / session race). One automatic hard
// reload; if it still fails, show a manual retry so the page is never
// a dead "Application error" screen.

export default function TreeError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useT();

  useEffect(() => {
    const key = "ft-tree-segment-error-reloaded";
    try {
      if (!sessionStorage.getItem(key)) {
        sessionStorage.setItem(key, "1");
        window.location.reload();
        return;
      }
      sessionStorage.removeItem(key);
    } catch {
      // sessionStorage blocked — fall through to manual UI.
    }
  }, [error]);

  return (
    <div className="mx-auto flex max-w-md flex-col items-start gap-3 px-4 py-16">
      <h2 className="text-lg font-semibold text-neutral-900">
        {t("treeErrorTitle")}
      </h2>
      <p className="text-sm text-neutral-600">{t("treeErrorBody")}</p>
      <button
        type="button"
        onClick={() => {
          try {
            sessionStorage.removeItem("ft-tree-segment-error-reloaded");
          } catch {
            /* ignore */
          }
          reset();
        }}
        className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800"
      >
        {t("treeErrorRetry")}
      </button>
    </div>
  );
}
