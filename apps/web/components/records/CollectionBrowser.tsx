"use client";
import { useState } from "react";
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
    t = researchCopy[locale === "nl" ? "nl" : "en"];
  const [result, setResult] = useState<Browse | null>(null),
    [archive, setArchive] = useState(""),
    [number, setNumber] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(false),
    [filter, setFilter] = useState("");
  async function load(a = "", n = "") {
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
  }
  return (
    <section className="mb-5 rounded-md border border-neutral-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{t.fulltext} · Open Archives</h3>
        <button
          disabled={busy}
          className={researchButton}
          onClick={() => void load()}
        >
          {busy ? t.busy : t.catalog}
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-3 text-sm text-amber-900">
          {t.error}
        </p>
      )}
      {result && (
        <>
          <nav className="mt-3 flex flex-wrap gap-2 text-xs">
            <button onClick={() => void load()} className="underline">
              {t.catalog}
            </button>
            {archive && (
              <button className="underline" onClick={() => void load(archive)}>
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
