"use client";
import Link from "next/link";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { collaboration } from "@/lib/collaboration/client";
import type { ChangeRow } from "@/lib/changes/types";
import type { Summary } from "@/lib/collaboration/types";
import { useCollaboration, useCollaborationLabels } from "./Provider";
import { ExplanationField, useExplanation } from "./ExplanationField";
const HistoryContext = createContext<{
  summaries: Summary[];
  selected: string[];
  toggle: (id: string) => void;
}>({ summaries: [], selected: [], toggle: () => {} });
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
        toggle: (id) => {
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
      {enabled && (
        <div className="mb-4 rounded-lg border border-neutral-200 bg-white p-3 text-sm">
          <p>{t.groupHelp}</p>
          {selected.length > 0 && (
            <>
              <p className="mt-2">
                {t.selected}: {selected.length}
              </p>
              <ExplanationField
                value={explanation.text}
                onChange={explanation.setText}
                disabled={busy}
              />
              <button
                disabled={
                  busy ||
                  selected.length < 2 ||
                  (!explanation.text.body.trim() && !explanation.text.sourceUrl)
                }
                onClick={() => void group()}
                className="rounded border border-neutral-300 px-3 py-2 disabled:opacity-50"
              >
                {busy ? t.saving : t.group}
              </button>
              <button
                className="ml-2 underline"
                onClick={() => setSelected([])}
              >
                {t.cancel}
              </button>
            </>
          )}
          {error && (
            <p role="alert" className="mt-2 text-red-700">
              {t.groupError}
            </p>
          )}
        </div>
      )}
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
  const { summaries, selected, toggle } = useContext(HistoryContext);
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
    <div className="mt-2 space-y-2 text-xs">
      {summary?.explanation && (
        <p className="line-clamp-3 whitespace-pre-wrap break-words rounded bg-neutral-50 p-2">
          <strong>{t.explanation}: </strong>
          {summary.explanation}
        </p>
      )}
      {summary?.sourceUrl && (
        <a
          className="block underline"
          href={summary.sourceUrl}
          target="_blank"
          rel="noopener noreferrer"
        >
          {t.sourceLink}
        </a>
      )}
      <div className="flex flex-wrap items-center gap-3">
        {row.is_self && (
          <label className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={selected.includes(row.id)}
              onChange={() => toggle(row.id)}
            />
            {t.select}
          </label>
        )}
        {summary ? (
          <Link
            className="underline"
            href={`/t/${treeId}/discussions/${summary.discussionId}`}
          >
            {t.discussion} ({summary.replyCount}) ·{" "}
            {summary.resolved ? t.resolved : t.open}
          </Link>
        ) : (
          <button
            disabled={busy}
            className="underline"
            onClick={() => void open()}
          >
            {busy ? t.loading : t.discussion}
          </button>
        )}
      </div>
      {error && <p role="alert">{t.error}</p>}
    </div>
  );
}
