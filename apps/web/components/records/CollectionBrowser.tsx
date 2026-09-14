"use client";
import { useCallback, useEffect, useState } from "react";
import { useLocale } from "@/lib/i18n/context";
import { researchButton, researchField } from "./research-styles";
import { researchCopy } from "@/lib/records/research/copy";
interface Browse {
  level: number;
  items: Array<{
    id: string;
    title: string;
    count: number | null;
    url: string;
  }>;
}
export function CollectionBrowser({
  treeId,
  onChoose,
}: {
  treeId: string;
  onChoose: (archive: string, archiveNumber: string, inventory: string) => void;
}) {
  const { locale } = useLocale(),
    t = researchCopy[locale === "pl" ? "pl" : locale === "nl" ? "nl" : "en"];
  const [result, setResult] = useState<Browse | null>(null),
    [archive, setArchive] = useState(""),
    [number, setNumber] = useState(""),
    [busy, setBusy] = useState(true),
    [error, setError] = useState(false),
    [filter, setFilter] = useState("");
  const load = useCallback(
    async (a = "", n = "") => {
      setBusy(true);
      setError(false);
      try {
        const response = await fetch(
          `/api/trees/${treeId}/records/research?browse=1&archive=${encodeURIComponent(a)}&archiveNumber=${encodeURIComponent(n)}`,
        );
        const body = await response.json();
        if (!response.ok) throw new Error();
        setResult(body.browse);
        setArchive(a);
        setNumber(n);
        setFilter("");
      } catch {
        setError(true);
      } finally {
        setBusy(false);
      }
    },
    [treeId],
  );
  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);
  return (
    <section className="mb-5 rounded-md border border-neutral-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{t.fulltext} · Open Archives</h3>
        {busy && (
          <p role="status" className="text-sm text-neutral-500">
            {t.loadingCollections}
          </p>
        )}
        {error && (
          <button
            disabled={busy}
            className={researchButton}
            onClick={() => void load(archive, number)}
          >
            {t.browseRecords}
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="mt-3 text-sm text-amber-900">
          {t.error}
        </p>
      )}
      {result && (
        <>
          {(archive || number) && (
            <button
              disabled={busy}
              className={`${researchButton} mt-3`}
              onClick={() => void (number ? load(archive) : load())}
            >
              <span aria-hidden="true">←</span> {t.backOneLevel}
            </button>
          )}
          <nav
            aria-label={t.catalog}
            className="mt-3 flex flex-wrap gap-2 text-xs"
          >
            <button
              disabled={busy}
              onClick={() => void load()}
              className="underline"
            >
              {t.catalog}
            </button>
            {archive && (
              <button
                disabled={busy}
                className="underline"
                onClick={() => void load(archive)}
              >
                {archive}
              </button>
            )}
            {number && <span>{number}</span>}
          </nav>
          <input
            className={`${researchField} mt-3`}
            aria-label={t.search}
            placeholder={t.search}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <ul className="mt-3 max-h-80 divide-y overflow-y-auto">
            {result.items
              .filter((i) =>
                `${i.title} ${i.id}`
                  .toLowerCase()
                  .includes(filter.toLowerCase()),
              )
              .map((i) => (
                <li
                  key={i.id}
                  className="flex items-start justify-between gap-3 py-3"
                >
                  <button
                    disabled={busy}
                    className="text-left text-sm text-neutral-700 hover:text-neutral-950 hover:underline focus-visible:outline-2 focus-visible:outline-neutral-400"
                    onClick={() =>
                      result.level === 1
                        ? void load(i.id)
                        : result.level === 2
                          ? void load(archive, i.id)
                          : onChoose(archive, number, i.id)
                    }
                  >
                    {i.id} · {i.title}
                    <span className="mt-1 block text-xs text-neutral-500">
                      {i.count?.toLocaleString(locale) ?? "?"}{" "}
                      {t.evidence.toLowerCase()}
                    </span>
                  </button>
                  {i.url && (
                    <a
                      className="shrink-0 text-xs underline"
                      href={i.url}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {t.original}
                    </a>
                  )}
                </li>
              ))}
          </ul>
        </>
      )}
    </section>
  );
}
