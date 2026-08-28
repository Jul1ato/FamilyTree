"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useT } from "@/lib/i18n/context";

// Search every tree from the overview.
//
// The tree page's search box is instant because the whole payload is
// already in the browser. This one cannot be — it spans trees that have
// not been loaded and, on a shared account, may never be — so it is a
// debounced fetch against /api/search/persons, which ranks with the same
// scorer the in-browser box uses.
//
// The result rows name their tree. That is the entire point of the
// feature: the question being asked is not "where in this tree" but
// "which tree", and an answer that does not say is not an answer.

interface Result {
  id: string;
  name: string;
  treeId: string;
  treeName: string;
  birth: string | null;
  death: string | null;
  fuzzy: boolean;
  matchedText: string | null;
}

/**
 * Long enough that a stalled key does not fire, short enough to feel
 * like typing. Each keystroke also cancels the request in flight, so a
 * fast typist costs one request rather than one per letter.
 */
const DEBOUNCE_MS = 220;

/** Below this, a query matches too much of any tree to be worth sending. */
const MIN_QUERY_LEN = 2;

function years(r: Result): string {
  const parts: string[] = [];
  if (r.birth) parts.push(r.birth.slice(0, 4));
  if (r.death) parts.push(r.death.slice(0, 4));
  return parts.join("–");
}

export function AllTreesSearch() {
  const t = useT();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Result[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [status, setStatus] = useState<"loading" | "done" | "error">("loading");
  // Which query the results in state actually answer.
  //
  // This is what makes "stale results" unrepresentable rather than
  // merely unlikely. Deleting back to one letter and typing a different
  // name used to leave the previous name's people on screen until the
  // new request landed; now anything that does not answer the query
  // currently in the box simply is not shown.
  const [resultsFor, setResultsFor] = useState("");
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const trimmed = query.trim();

  useEffect(() => {
    if (trimmed.length < MIN_QUERY_LEN) {
      // Nothing to clear: `resultsFor` no longer matches what is in the
      // box, so the panel below already treats the held results as not
      // belonging to this query.
      abortRef.current?.abort();
      return;
    }

    const timer = setTimeout(() => {
      // Abort the previous request before starting another. Without
      // this, two responses race and the slower one — for an older,
      // shorter query — can land last and overwrite the right answer.
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setStatus("loading");

      fetch(`/api/search/persons?q=${encodeURIComponent(trimmed)}`, {
        signal: controller.signal,
      })
        .then(async (res) => {
          if (!res.ok) throw new Error(String(res.status));
          return (await res.json()) as { results: Result[]; truncated: boolean };
        })
        .then((body) => {
          setResults(body.results);
          setTruncated(body.truncated);
          setResultsFor(trimmed);
          setActive(0);
          setStatus("done");
        })
        .catch((err: unknown) => {
          if (err instanceof DOMException && err.name === "AbortError") return;
          setResults([]);
          setResultsFor(trimmed);
          setStatus("error");
        });
    }, DEBOUNCE_MS);

    return () => clearTimeout(timer);
  }, [trimmed]);

  // Abort anything still in flight when the page navigates away.
  useEffect(() => () => abortRef.current?.abort(), []);

  useEffect(() => {
    if (!open) return;
    // pointerdown so a scroll-starting touch on phones also closes it.
    const onDown = (e: PointerEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  const go = useCallback(
    (r: Result) => {
      setOpen(false);
      router.push(`/t/${r.treeId}/tree-v6/${r.id}`);
    },
    [router]
  );

  // Everything below reads `shown`, never `results` — so a row can only
  // be navigated to, or opened by Enter, while it still answers what is
  // in the box.
  const fresh = resultsFor === trimmed;
  const shown = fresh ? results : [];

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      setOpen(false);
      return;
    }
    if (!shown.length) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => (i + 1) % shown.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => (i - 1 + shown.length) % shown.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const chosen = shown[active] ?? shown[0];
      if (chosen) go(chosen);
    }
  };

  const showPanel = open && trimmed.length >= MIN_QUERY_LEN;
  const pending = !fresh || status === "loading";

  return (
    <div ref={boxRef} className="relative mb-4">
      <svg
        aria-hidden="true"
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.8}
        className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400"
      >
        <circle cx="9" cy="9" r="5.5" />
        <path d="M13.2 13.2 17.5 17.5" strokeLinecap="round" />
      </svg>
      <input
        type="search"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
        placeholder={t("searchAllTreesPlaceholder")}
        aria-label={t("searchAllTreesPlaceholder")}
        title={t("searchHelp")}
        role="combobox"
        aria-expanded={showPanel}
        aria-controls="all-trees-results"
        aria-autocomplete="list"
        className="w-full rounded-md border border-neutral-300 bg-white py-2 pl-9 pr-3 text-sm text-neutral-800 shadow-sm outline-none placeholder:text-neutral-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
      />

      {showPanel ? (
        <div className="absolute left-0 right-0 top-full z-30 mt-1 overflow-hidden rounded-md border border-neutral-200 bg-white shadow-lg">
          {fresh && status === "error" ? (
            <p className="px-3 py-2 text-sm text-neutral-500">
              {t("searchAllTreesFailed")}
            </p>
          ) : shown.length === 0 ? (
            <p className="px-3 py-2 text-sm text-neutral-500">
              {pending ? t("searching") : t("searchNoResults")}
            </p>
          ) : (
            <>
              <ul id="all-trees-results" role="listbox" className="max-h-80 overflow-auto py-1">
                {shown.map((r, i) => (
                  <li key={`${r.treeId}:${r.id}`}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={i === active}
                      onClick={() => go(r)}
                      onMouseEnter={() => setActive(i)}
                      className={`flex w-full items-baseline justify-between gap-3 px-3 py-2 text-left ${
                        i === active ? "bg-blue-50" : "hover:bg-neutral-50"
                      }`}
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-sm text-neutral-900">
                          {r.name || t("unnamed")}
                          {r.fuzzy && r.matchedText ? (
                            <span className="ml-1.5 text-[11px] text-neutral-400">
                              ≈ {r.matchedText}
                            </span>
                          ) : null}
                        </span>
                        {/* The answer to the question actually being
                            asked, so it gets its own line rather than a
                            corner. */}
                        <span className="block truncate text-xs text-neutral-500">
                          {r.treeName}
                        </span>
                      </span>
                      <span className="shrink-0 text-xs text-neutral-500">
                        {years(r)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              {truncated ? (
                <p className="border-t border-neutral-100 bg-neutral-50 px-3 py-1.5 text-[11px] text-neutral-500">
                  {t("searchTruncated")}
                </p>
              ) : null}
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
