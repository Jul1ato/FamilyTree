"use client";
import Link from "next/link";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { collaboration } from "@/lib/collaboration/client";
import type { ChangeRow } from "@/lib/changes/types";
import type { Summary } from "@/lib/collaboration/types";
import { useCollaboration, useCollaborationLabels } from "./Provider";
import { useExplanation } from "./ExplanationField";
import { Icon, inputClass, primaryButton, quietButton } from "./Primitives";
const HistoryContext = createContext<{
  summaries: Summary[];
  selected: string[];
  selecting: boolean;
  toggle: (id: string) => void;
}>({ summaries: [], selected: [], selecting: false, toggle: () => {} });
export function useHistorySummaries() {
  return useContext(HistoryContext).summaries;
}
export function HistoryCollaboration(
  props: Parameters<typeof ActiveHistory>[0],
) {
  const enabled = useCollaboration();
  return enabled ? <ActiveHistory {...props} /> : <>{props.children}</>;
}
function ActiveHistory({
  treeId,
  rows,
  children,
}: {
  treeId: string;
  rows: ChangeRow[];
  children: React.ReactNode;
}) {
  const enabled = useCollaboration();
  const t = useCollaborationLabels();
  const router = useRouter();
  const [summaries, setSummaries] = useState<Summary[]>([]);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const explanation = useExplanation();
  const request = useRef<{ key: string; id: string } | null>(null);
  const ids = rows.map((r) => r.id).join(",");
  useEffect(() => {
    if (!enabled || !ids) return;
    let live = true;
    const chunks = ids.split(",");
    Promise.all(
      Array.from({ length: Math.ceil(chunks.length / 100) }, (_, i) =>
        collaboration<Summary[]>(treeId, "summaries", {
          changeIds: chunks.slice(i * 100, i * 100 + 100),
        }),
      ),
    )
      .then((result) => {
        if (live) setSummaries(result.flat());
      })
      .catch(() => {
        if (live) setError(true);
      });
    return () => {
      live = false;
    };
  }, [treeId, enabled, ids]);
  async function group() {
    setBusy(true);
    setError(false);
    const key = JSON.stringify([selected, explanation.text]);
    if (request.current?.key !== key)
      request.current = { key, id: crypto.randomUUID() };
    try {
      const d = await collaboration<{ id: string }>(treeId, "group", {
        changeIds: selected,
        ...explanation.text,
        requestId: request.current.id,
      });
      router.push(`/t/${treeId}/discussions/${d.id}`);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <HistoryContext.Provider
      value={{
        summaries,
        selected,
        selecting,
        toggle: (id) => {
          if (busy) return;
          const ids = summaries.find((s) => s.changeId === id)?.changeIds ?? [
            id,
          ];
          setSelected((prev) =>
            prev.includes(id)
              ? prev.filter((x) => !ids.includes(x))
              : [...new Set([...prev, ...ids])],
          );
        },
      }}
    >
      <div
        className={
          selecting
            ? "sm:sticky sm:top-0 z-20 mb-5 rounded-2xl border border-emerald-200 bg-white p-4 text-sm shadow-sm"
            : "mb-4 flex justify-end"
        }
      >
        {!selecting ? (
          <button className={quietButton} onClick={() => setSelecting(true)}>
            <Icon name="group" />
            {t.groupStart}
          </button>
        ) : (
          <>
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-semibold text-neutral-800">{t.groupStart}</p>
                <p className="mt-1 text-xs leading-relaxed text-neutral-500">
                  {t.groupSelectHint}
                </p>
              </div>
              <button
                disabled={busy}
                aria-label={t.cancel}
                className={`${quietButton} !px-2`}
                onClick={() => {
                  setSelected([]);
                  setSelecting(false);
                }}
              >
                <Icon name="close" />
              </button>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-emerald-800">
                {t.selected}: {selected.length}
              </span>
              <span className="text-xs text-neutral-500">
                {selected.length < 2
                  ? t.groupCountHint
                  : t.groupExplanationHint}
              </span>
            </div>
            {selected.length >= 2 && (
              <>
                <label className="mt-3 block">
                  <span className="sr-only">{t.explanation}</span>
                  <textarea
                    rows={2}
                    maxLength={4000}
                    disabled={busy}
                    value={explanation.text.body}
                    placeholder={t.explanationPlaceholder}
                    onChange={(e) =>
                      explanation.setText({
                        ...explanation.text,
                        body: e.target.value,
                      })
                    }
                    className={inputClass}
                  />
                </label>
                <details className="my-2">
                  <summary
                    className={`${quietButton} w-fit cursor-pointer list-none !min-h-8 !px-0 !text-xs [&::-webkit-details-marker]:hidden`}
                  >
                    <Icon name="link" className="h-3.5 w-3.5" />
                    {t.addSource}
                  </summary>
                  <label className="my-2 block">
                    <span className="sr-only">{t.source}</span>
                    <input
                      type="url"
                      maxLength={2000}
                      disabled={busy}
                      value={explanation.text.sourceUrl}
                      placeholder="https://…"
                      onChange={(e) =>
                        explanation.setText({
                          ...explanation.text,
                          sourceUrl: e.target.value,
                        })
                      }
                      className={inputClass}
                    />
                  </label>
                </details>
                <button
                  disabled={
                    busy ||
                    (!explanation.text.body.trim() &&
                      !explanation.text.sourceUrl)
                  }
                  onClick={() => void group()}
                  className={primaryButton}
                >
                  <Icon name="group" />
                  {busy ? t.saving : t.group}
                </button>
              </>
            )}
          </>
        )}
        {error && (
          <p role="alert" className="mt-2 text-sm text-red-700">
            {t.groupError}
          </p>
        )}
      </div>
      {children}
    </HistoryContext.Provider>
  );
}
export function ChangeCollaboration(props: Parameters<typeof ActiveChange>[0]) {
  const enabled = useCollaboration();
  return enabled ? <ActiveChange {...props} /> : null;
}
function ActiveChange({ treeId, row }: { treeId: string; row: ChangeRow }) {
  const enabled = useCollaboration();
  const t = useCollaborationLabels();
  const router = useRouter();
  const { summaries, selected, selecting, toggle } = useContext(HistoryContext);
  const summary = summaries.find((s) => s.changeId === row.id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  if (!enabled) return null;
  async function open() {
    setBusy(true);
    setError(false);
    try {
      const d = await collaboration<{ id: string }>(treeId, "open", {
        changeId: row.id,
      });
      router.push(`/t/${treeId}/discussions/${d.id}`);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mt-3 space-y-2 text-xs">
      {(summary?.explanation || summary?.sourceUrl) && (
        <div className="rounded-r-xl border-l-2 border-emerald-600/40 bg-emerald-50/40 px-3 py-2.5">
          {summary.explanation && (
            <p className="line-clamp-3 whitespace-pre-wrap break-words text-sm leading-relaxed text-neutral-600">
              {summary.explanation}
            </p>
          )}
          {summary.sourceUrl && (
            <a
              className="mt-1 inline-flex min-h-7 items-center gap-1.5 text-emerald-800 hover:underline"
              href={summary.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              <Icon name="link" className="h-3 w-3" />
              {t.sourceLink}
            </a>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        {row.is_self && selecting && (
          <label className="flex min-h-9 cursor-pointer items-center gap-2 rounded-lg bg-emerald-50 px-2.5 text-emerald-900">
            <input
              type="checkbox"
              className="h-4 w-4 accent-emerald-800"
              checked={selected.includes(row.id)}
              onChange={() => toggle(row.id)}
            />
            {t.select}
          </label>
        )}
        {summary ? (
          <Link
            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2 text-neutral-500 hover:bg-neutral-100 hover:text-emerald-800"
            href={`/t/${treeId}/discussions/${summary.discussionId}`}
          >
            <Icon name="chat" className="h-3.5 w-3.5" />
            {t.discussion}
            {summary.replyCount > 0 && (
              <span className="rounded-full bg-neutral-100 px-1.5 tabular-nums">
                {summary.replyCount}
              </span>
            )}
            {summary.resolved && (
              <span className="ml-1 inline-flex items-center gap-1 text-emerald-700">
                <Icon name="check" className="h-3 w-3" />
                {t.resolved}
              </span>
            )}
          </Link>
        ) : (
          <button
            disabled={busy}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2 text-neutral-500 hover:bg-neutral-100 hover:text-emerald-800 disabled:opacity-50"
            onClick={() => void open()}
          >
            <Icon name="chat" className="h-3.5 w-3.5" />
            {busy ? t.loading : t.discussion}
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-red-700">
          {t.error}
        </p>
      )}
    </div>
  );
}
