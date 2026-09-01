"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useT } from "@/lib/i18n/context";
import { Dialog } from "@/components/ui/Dialog";

// "Which person, in this tree?" — a small modal for header-nav tools that
// need a person to act on (photo colorizer, etc.) when the user isn't
// already looking at one.
//
// /api/search/persons is cross-tree by design (it's the same endpoint
// AllTreesSearch.tsx uses from /trees), so every response here is
// filtered client-side down to this component's treeId before it's shown
// or navigable — a match in a different tree the caller is a member of
// must never be selectable from here.
//
// Debounce + arrow-key nav follow AllTreesSearch.tsx's pattern, adapted
// from an absolutely-positioned dropdown to a list inside the Dialog body.

interface Result {
  id: string;
  name: string;
  treeId: string;
  birth: string | null;
  death: string | null;
}

/** Matches AllTreesSearch.tsx's own debounce window. */
const DEBOUNCE_MS = 220;

function years(r: Result): string {
  const parts: string[] = [];
  if (r.birth) parts.push(r.birth.slice(0, 4));
  if (r.death) parts.push(r.death.slice(0, 4));
  return parts.join("–");
}

export function PersonPickerDialog({
  treeId,
  open,
  onClose,
  onSelect,
}: {
  treeId: string;
  open: boolean;
  onClose: () => void;
  onSelect: (personId: string) => void;
}) {
  const t = useT();
  const titleId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Result[]>([]);
  // Which query the results in state actually answer — see
  // AllTreesSearch.tsx for why this is what makes stale results
  // unrepresentable rather than merely unlikely.
  const [resultsFor, setResultsFor] = useState("");
  const [status, setStatus] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [active, setActive] = useState(0);
  const abortRef = useRef<AbortController | null>(null);

  const trimmed = query.trim();

  // Closed -> open: forget last time's search and focus the input.
  useEffect(() => {
    if (!open) return;
    setQuery(""); // eslint-disable-line react-hooks/set-state-in-effect
    setResults([]);
    setResultsFor("");
    setStatus("idle");
    setActive(0);
    abortRef.current?.abort();
    const id = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(id);
  }, [open]);

  useEffect(() => {
    if (!open || trimmed === "") {
      // Nothing to clear: `resultsFor` no longer matches what is in the
      // box, so the empty query is already treated as having no results.
      abortRef.current?.abort();
      return;
    }

    const timer = setTimeout(() => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setStatus("loading");

      fetch(`/api/search/persons?q=${encodeURIComponent(trimmed)}`, {
        signal: controller.signal,
      })
        .then(async (res) => {
          if (!res.ok) throw new Error(String(res.status));
          return (await res.json()) as { results: Result[] };
        })
        .then((body) => {
          setResults(body.results.filter((r) => r.treeId === treeId));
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
  }, [trimmed, open, treeId]);

  // Abort anything still in flight when the dialog unmounts.
  useEffect(() => () => abortRef.current?.abort(), []);

  // Everything below reads `shown`, never `results` — so a row can only
  // be selected while it still answers what is in the box.
  const fresh = resultsFor === trimmed;
  const shown = fresh ? results : [];
  const pending = trimmed !== "" && (!fresh || status === "loading");

  function select(id: string) {
    onSelect(id);
    onClose();
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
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
      if (chosen) select(chosen.id);
    }
  }

  return (
    <Dialog open={open} onClose={onClose} size="sm" mobile="sheet" labelledBy={titleId}>
      <div className="flex shrink-0 items-center justify-between border-b border-neutral-100 px-4 py-3">
        <div id={titleId} className="text-base font-semibold">
          {t("personPickerTitle")}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="text-xs text-neutral-500 hover:text-neutral-900"
        >
          {t("shareBranchClose")}
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <input
          ref={inputRef}
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={t("personPickerPlaceholder")}
          aria-label={t("personPickerPlaceholder")}
          role="combobox"
          aria-expanded={shown.length > 0}
          aria-controls="person-picker-results"
          aria-autocomplete="list"
          className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-800 shadow-sm outline-none placeholder:text-neutral-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
        />

        <div className="mt-3">
          {trimmed === "" ? null : fresh && status === "error" ? (
            <p className="px-1 py-2 text-sm text-neutral-500">{t("personPickerError")}</p>
          ) : pending ? (
            <p className="px-1 py-2 text-sm text-neutral-500">{t("personPickerSearching")}</p>
          ) : shown.length === 0 ? (
            <p className="px-1 py-2 text-sm text-neutral-500">{t("personPickerNoResults")}</p>
          ) : (
            <ul id="person-picker-results" role="listbox" className="max-h-80 overflow-auto">
              {shown.map((r, i) => (
                <li key={r.id}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={i === active}
                    onClick={() => select(r.id)}
                    onMouseEnter={() => setActive(i)}
                    className={`flex w-full items-baseline justify-between gap-3 rounded px-3 py-2 text-left ${
                      i === active ? "bg-blue-50" : "hover:bg-neutral-50"
                    }`}
                  >
                    <span className="min-w-0 truncate text-sm text-neutral-900">{r.name}</span>
                    <span className="shrink-0 text-xs text-neutral-500">{years(r)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Dialog>
  );
}
