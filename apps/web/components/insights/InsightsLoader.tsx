"use client";
import { useLocale } from "@/lib/i18n/context";
import { useCallback } from "react";
import { useSessionQuery } from "@/lib/query/provider";
import { readJson } from "@/lib/query/store";
import type { InsightsQuery } from "@/lib/insights/types";
import type { publicSnapshot } from "@/lib/insights/server";
import { InsightsPage } from "./InsightsPage";
import InsightsLoading from "@/app/t/[treeId]/insights/loading";

export function InsightsLoader({
  treeId,
  query,
}: {
  treeId: string;
  query: InsightsQuery;
}) {
  const { locale } = useLocale();
  const parameters = JSON.stringify({ ...query, topic: "overview" });
  const loader = useCallback(
    (signal: AbortSignal) =>
      readJson<ReturnType<typeof publicSnapshot>>(
        `/api/trees/${treeId}/insights?q=${encodeURIComponent(parameters)}`,
        signal,
      ),
    [treeId, parameters],
  );
  const result = useSessionQuery("insights", JSON.parse(parameters), loader);
  if (!result.data)
    return result.error ? (
      <div role="alert">
        <button onClick={() => void result.refresh()}>
          {locale === "pl" ? "Spróbuj ponownie" : locale === "nl" ? "Opnieuw" : "Retry"}
        </button>
      </div>
    ) : (
      <InsightsLoading />
    );
  return (
    <div data-perf-refreshing={result.refreshing}>
      <InsightsPage
        treeId={treeId}
        initial={result.data}
        initialQuery={query}
        onRefresh={result.refresh}
      />
      {!!result.error && (
        <p role="status">
          <button onClick={() => void result.refresh()}>
            {locale === "pl" ? "Odświeżanie nie powiodło się. Spróbuj ponownie" : locale === "nl"
              ? "Vernieuwen mislukt. Opnieuw proberen"
              : "Refresh failed. Retry"}
          </button>
        </p>
      )}
    </div>
  );
}
