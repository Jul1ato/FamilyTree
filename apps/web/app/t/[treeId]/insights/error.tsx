"use client";

import { useLocale } from "@/lib/i18n/context";

export default function InsightsError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const { locale } = useLocale();
  const nl = locale === "nl";
  return (
    <main className="mx-auto w-full max-w-7xl space-y-4 px-4 py-8 sm:px-8">
      <h1 className="text-3xl font-semibold">
        {nl ? "Familie-inzichten" : "Family Insights"}
      </h1>
      <p role="alert">
        {nl
          ? "De familiestatistieken konden niet worden geladen. Probeer het opnieuw."
          : "Family statistics could not be loaded. Please try again."}
      </p>
      <button
        type="button"
        onClick={reset}
        className="rounded-md bg-teal-800 px-4 py-2 text-white"
      >
        {nl ? "Opnieuw proberen" : "Retry statistics"}
      </button>
    </main>
  );
}
