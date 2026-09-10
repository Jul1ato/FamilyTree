"use client";

import { useLocale } from "@/lib/i18n/context";

export default function InsightsLoading() {
  const { locale } = useLocale();
  return (
    <main
      className="mx-auto w-full max-w-7xl space-y-7 px-4 py-8 sm:px-8"
      aria-busy="true"
    >
      <h1 className="text-3xl font-semibold">
        {locale === "nl" ? "Familie-inzichten" : "Family Insights"}
      </h1>
      <p role="status">
        {locale === "nl"
          ? "Familiestatistieken laden…"
          : "Loading family statistics…"}
      </p>
      <div aria-hidden="true" className="space-y-7">
        <div className="h-28 rounded-2xl bg-neutral-100" />
        <div className="grid gap-4 lg:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-64 rounded-2xl bg-teal-50" />
          ))}
        </div>
      </div>
    </main>
  );
}
