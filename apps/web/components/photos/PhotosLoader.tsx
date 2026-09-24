"use client";
import { useLocale } from "@/lib/i18n/context";
import { useCallback, useEffect } from "react";
import { useSessionQuery, useQueryScope } from "@/lib/query/provider";
import { readJson } from "@/lib/query/store";
import { PhotosWorkspace } from "./PhotosWorkspace";
import type { PhotoLibrary, PhotoBootstrap } from "@/lib/photos/types";
export function PhotosLoader({
  treeId,
  portraits,
  page,
  query,
  bootstrap,
}: {
  treeId: string;
  portraits: boolean;
  page: number;
  query: string;
  bootstrap?: PhotoBootstrap;
}) {
  const { locale } = useLocale();
  const params = new URLSearchParams({
    view: portraits ? "portraits" : "photos",
    page: String(page),
    q: query,
  }).toString();
  const loader = useCallback(
    (signal: AbortSignal) =>
      readJson<PhotoLibrary>(
        `/api/trees/${treeId}/photos?${params}`,
        signal,
      ),
    [treeId, params],
  );
  const scope = useQueryScope();
  const initial = bootstrap?.userId === scope?.userId ? bootstrap : undefined;
  const result = useSessionQuery("photos", { portraits, page, query }, loader, true, initial?.data ?? undefined, initial?.readAt);
  const refresh = result.refresh;
  useEffect(() => {
    const update = () => { if (document.visibilityState === "visible") void refresh(); };
    window.addEventListener("focus", update); window.addEventListener("online", update);
    return () => { window.removeEventListener("focus", update); window.removeEventListener("online", update); };
  }, [refresh]);
  if (!result.data && !result.error)
    return (
      <main aria-busy="true" className="mx-auto max-w-7xl p-8">
        <div className="h-8 w-48 animate-pulse rounded bg-neutral-100" />
        <div className="mt-8 grid grid-cols-2 gap-4 sm:grid-cols-4">
          {Array.from({ length: 8 }, (_, i) => (
            <div
              key={i}
              className="aspect-[4/3] animate-pulse rounded-xl bg-neutral-100"
            />
          ))}
        </div>
      </main>
    );
  return (
    <div data-perf-refreshing={result.refreshing}>
      <PhotosWorkspace
        onRetry={() => void result.refresh()}
        refreshing={result.refreshing}
        treeId={treeId}
        portraits={portraits}
        page={page}
        query={query}
        items={result.data?.items ?? []}
        total={result.data?.total ?? 0}
        failed={!result.data && !!result.error}
      />
      {!!result.error && result.data && (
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
