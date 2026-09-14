"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useLocale } from "@/lib/i18n/context";
import { contentBatches } from "@/lib/i18n/content";

const ContentContext = createContext<(text: string) => string>((text) => text);
export const useContentTranslation = () => useContext(ContentContext);

// Only keep translations in the mounted drawer; never persist private notes.
export function ContentTranslation({ treeId, texts, enabled, children }: {
  treeId: string; texts: string[]; enabled: boolean; children: ReactNode;
}) {
  const { locale } = useLocale();
  const copy = locale === "pl" ? {
    original: "Wyświetlany jest tekst źródłowy.", translated: "Tłumaczenie automatyczne na język polski.",
    show: "Pokaż po polsku", source: "Pokaż oryginał", retry: "Spróbuj ponownie",
    failed: "Tłumaczenie jest niedostępne. Wyświetlany jest tekst źródłowy.",
    loading: "Tłumaczenie notatek i opisów wydarzeń na język polski…",
  } : {
    original: "Showing original text.", translated: "Automatically translated into English.",
    show: "Show English", source: "Show original", retry: "Retry",
    failed: "Translation unavailable. Showing original text.", loading: "Translating notes and event text into English…",
  };
  const active = enabled && locale !== "nl";
  const key = JSON.stringify([treeId, locale, [...new Set(texts.filter((text) => text.trim()))]]);
  const [result, setResult] = useState<{ key: string; values: Map<string, string> } | null>(null);
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const [original, setOriginal] = useState(false);
  const [retry, setRetry] = useState(0);
  const cache = useRef(new Map<string, string>());
  useEffect(() => {
    if (!active || result?.key === key) return;
    const controller = new AbortController();
    const [, , source] = JSON.parse(key) as [string, string, string[]];
    async function translate() {
      try {
        const values = new Map<string, string>();
        const cacheKey = (text: string) => JSON.stringify([treeId, locale, text]);
        for (const text of source) {
          const cached = cache.current.get(cacheKey(text));
          if (cached !== undefined) values.set(text, cached);
        }
        for (const batch of contentBatches(source.filter((text) => !values.has(text)))) {
          const response = await fetch(`/api/trees/${treeId}/translate`, {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ texts: batch, locale }), signal: controller.signal,
          });
          if (!response.ok) throw new Error("Translation unavailable");
          const body = await response.json();
          if (!Array.isArray(body.texts) || body.texts.length !== batch.length || body.texts.some((text: unknown) => typeof text !== "string" || !text.trim())) throw new Error("Invalid translation");
          if (controller.signal.aborted) return;
          batch.forEach((text, index) => {
            values.set(text, body.texts[index]);
            cache.current.set(cacheKey(text), body.texts[index]);
          });
          // Cap memory if the source is repeatedly edited in a long session.
          while (cache.current.size > 200) cache.current.delete(cache.current.keys().next().value!);
        }
        if (!controller.signal.aborted) setResult({ key, values });
      } catch {
        if (!controller.signal.aborted) setFailedKey(key);
      }
    }
    void translate();
    return () => controller.abort();
  }, [active, key, treeId, locale, retry, result?.key]);
  const ready = result?.key === key;
  const failed = failedKey === key;
  const translate = (text: string) => active && ready && !original ? result.values.get(text) ?? text : text;
  return <ContentContext.Provider value={translate}>
    {active && texts.some((text) => text.trim()) ? <div className="mx-4 mt-3 rounded-md bg-neutral-50 p-2 text-xs text-neutral-600" role="status">
      {ready ? <>{original ? copy.original : copy.translated} <button type="button" className="underline" onClick={() => setOriginal(!original)}>{original ? copy.show : copy.source}</button></>
        : failed ? <>{copy.failed} <button type="button" className="underline" onClick={() => { setFailedKey(null); setRetry(retry + 1); }}>{copy.retry}</button></>
        : copy.loading}
    </div> : null}
    {children}
  </ContentContext.Provider>;
}
