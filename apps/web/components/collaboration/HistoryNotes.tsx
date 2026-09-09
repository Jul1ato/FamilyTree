"use client";
import { useEffect, useId, useState } from "react";
import { collaboration } from "@/lib/collaboration/client";
import type { Discussion, Summary } from "@/lib/collaboration/types";
import { useCollaborationLabels } from "./Provider";
import { Icon, Time } from "./Primitives";
import { SafeText } from "./DiscussionPanel";

/** Reading context never creates a discussion, subscribes, or changes read state. */
export function HistoryNotes({
  treeId,
  summary,
}: {
  treeId: string;
  summary: Summary;
}) {
  const t = useCollaborationLabels();
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const [data, setData] = useState<Discussion | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!expanded) return;
    let alive = true;
    collaboration<Discussion>(treeId, "discussion", {
      discussionId: summary.discussionId,
    })
      .then((next) => {
        if (alive) {
          setData(next);
          setHasMore(next.posts.length === 50);
        }
      })
      .catch(() => {
        if (alive) setError(true);
      })
      .finally(() => {
        if (alive) setBusy(false);
      });
    return () => {
      alive = false;
    };
  }, [expanded, treeId, summary.discussionId, attempt]);
  async function more() {
    if (!data) return;
    setBusy(true);
    setError(false);
    try {
      const last = data.posts.at(-1);
      const next = await collaboration<Discussion>(treeId, "discussion", {
        discussionId: summary.discussionId,
        beforeTime: last?.created_at,
        beforeId: last?.id,
      });
      setData((previous) =>
        previous
          ? {
              ...next,
              posts: [
                ...previous.posts,
                ...next.posts.filter(
                  (p) => !previous.posts.some((old) => old.id === p.id),
                ),
              ],
            }
          : next,
      );
      setHasMore(next.posts.length === 50);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  const notes =
    data?.posts.filter((p) => p.kind === "explanation" && !p.removed_at) ?? [];
  const preview = summary.explanation ?? "";
  const shortened = preview.length > 280 || preview.split("\n").length > 3;
  const previewText = shortened
    ? preview.split("\n").slice(0, 3).join("\n").slice(0, 280).trimEnd() + "…"
    : preview;
  return (
    <section
      aria-label={t.changeNotes}
      className="rounded-r-md border-l-2 border-neutral-300 bg-neutral-50 px-3 py-2.5"
    >
      <div className="mb-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h4 className="text-xs font-medium text-neutral-500">{t.whyChanged}</h4>
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={id}
          onClick={() => {
            if (!expanded) {
              setBusy(true);
              setError(false);
              setData(null);
            }
            setExpanded((v) => !v);
          }}
          className="inline-flex min-h-8 items-center gap-1 text-xs font-medium text-neutral-700 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-400"
        >
          {expanded ? t.closeNotes : t.readNotes}
          <Icon
            name="chevron"
            className={`h-3 w-3 ${expanded ? "rotate-90" : ""}`}
          />
        </button>
      </div>
      {!expanded && (
        <>
          {preview && (
            <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-neutral-700">
              {previewText}
            </p>
          )}
          {summary.sourceUrl && (
            <a
              className="mt-1 inline-flex min-h-8 items-center gap-1.5 text-xs text-neutral-700 underline underline-offset-2"
              href={summary.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              <Icon name="link" className="h-3 w-3" />
              {t.sourceLink}
            </a>
          )}
        </>
      )}
      {expanded && (
        <div id={id}>
          {busy && (
            <p role="status" className="py-2 text-xs text-neutral-500">
              {t.loading}
            </p>
          )}
          {error && (
            <p role="alert" className="py-2 text-xs text-red-700">
              {t.notesError}
              <button
                type="button"
                className="ml-2 min-h-8 underline"
                onClick={() => {
                  setBusy(true);
                  setError(false);
                  setData(null);
                  setAttempt((v) => v + 1);
                }}
              >
                {t.retry}
              </button>
            </p>
          )}
          {data && !error && (
            <>
              <ol className="divide-y divide-neutral-200/70">
                {notes.map((note) => (
                  <li key={note.id} className="py-3 first:pt-1">
                    <div className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-xs font-medium text-neutral-800">
                        {note.author_name ?? t.member}
                      </span>
                      <Time value={note.created_at} />
                    </div>
                    <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-neutral-700">
                      <SafeText text={note.body} />
                    </p>
                    {note.source_url && (
                      <a
                        className="mt-1 inline-flex min-h-8 items-center gap-1.5 text-xs text-neutral-700 underline underline-offset-2"
                        href={note.source_url}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <Icon name="link" className="h-3 w-3" />
                        {t.sourceLink}
                      </a>
                    )}
                  </li>
                ))}
              </ol>
              {notes.length === 0 && !hasMore && (
                <p className="py-2 text-xs text-neutral-500">{t.noNotes}</p>
              )}
              {hasMore && (
                <button
                  type="button"
                  disabled={busy}
                  className="min-h-9 text-xs font-medium text-neutral-700 underline disabled:opacity-50"
                  onClick={() => void more()}
                >
                  {t.more}
                </button>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
