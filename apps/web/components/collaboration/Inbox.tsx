"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { collaboration } from "@/lib/collaboration/client";
import type { Inbox as InboxData } from "@/lib/collaboration/types";
import { useCollaboration, useCollaborationLabels } from "./Provider";
export function useInbox(treeId: string) {
  const enabled = useCollaboration();
  const [data, setData] = useState<InboxData | null>(null);
  const [error, setError] = useState(false);
  const reload = useCallback(async () => {
    if (!enabled) return;
    try {
      setData(await collaboration<InboxData>(treeId, "inbox"));
      setError(false);
    } catch {
      setData(null);
      setError(true);
    }
  }, [treeId, enabled]);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const poll = () => {
      if (active && document.visibilityState === "visible") void reload();
    };
    poll();
    const timer = setInterval(poll, 30000);
    window.addEventListener("focus", poll);
    window.addEventListener("collaboration-read", poll);
    document.addEventListener("visibilitychange", poll);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("focus", poll);
      window.removeEventListener("collaboration-read", poll);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [enabled, reload]);
  return { enabled, data, setData, error, reload };
}
export function InboxLink({ treeId }: { treeId: string }) {
  const { enabled, data, error } = useInbox(treeId);
  const t = useCollaborationLabels();
  if (!enabled) return null;
  return (
    <Link
      href={`/t/${treeId}/inbox`}
      className="rounded-md px-2 py-2 text-sm hover:bg-neutral-100"
      aria-label={`${t.inbox}${data && !error ? `, ${data.unread} ${t.unread}` : ""}`}
    >
      {t.inbox}
      {!!data?.unread && !error && (
        <span className="ml-1 rounded-full bg-neutral-900 px-1.5 py-0.5 text-xs text-white">
          {data.unread}
        </span>
      )}
    </Link>
  );
}
export function Inbox({ treeId }: { treeId: string }) {
  const { enabled, data, setData, error, reload } = useInbox(treeId);
  const t = useCollaborationLabels();
  const [older, setOlder] = useState<InboxData["items"]>([]);
  const [hasMore, setHasMore] = useState(true);
  const [busy, setBusy] = useState(false);
  const [writeError, setWriteError] = useState(false);
  async function read(eventId?: string) {
    setBusy(true);
    setWriteError(false);
    try {
      const next = await collaboration<InboxData>(
        treeId,
        eventId ? "read" : "readAll",
        eventId ? { eventId } : { through: data?.asOf },
      );
      setData(next);
      setOlder((prev) =>
        prev.map((x) =>
          !eventId || x.id === eventId ? { ...x, read_at: next.asOf } : x,
        ),
      );
      window.dispatchEvent(new Event("collaboration-read"));
    } catch {
      setWriteError(true);
    } finally {
      setBusy(false);
    }
  }
  const items = data
    ? [
        ...data.items,
        ...older.filter((x) => !data.items.some((n) => n.id === x.id)),
      ]
    : [];
  async function more() {
    setBusy(true);
    try {
      const last = items.at(-1);
      const next = await collaboration<InboxData>(treeId, "inbox", {
        beforeTime: last?.created_at,
        beforeId: last?.id,
      });
      setOlder([
        ...older,
        ...next.items.filter((n) => !items.some((x) => x.id === n.id)),
      ]);
      setHasMore(next.items.length === 50);
    } catch {
      setWriteError(true);
    } finally {
      setBusy(false);
    }
  }
  if (!enabled) return <p className="p-6">{t.unavailable}</p>;
  return (
    <main className="mx-auto max-w-3xl space-y-4 p-4 sm:p-6">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">{t.inbox}</h1>
        <button
          className="rounded border border-neutral-300 px-3 py-2 text-sm"
          disabled={busy || !data?.unread}
          onClick={() => void read()}
        >
          {t.markAllRead}
        </button>
      </div>
      {(error || writeError) && (
        <p role="alert">
          {t.error}
          <button className="ml-2 underline" onClick={() => void reload()}>
            {t.retry}
          </button>
        </p>
      )}
      {!data && !error && <p role="status">{t.loading}</p>}
      {data && items.length === 0 && (
        <p className="rounded border p-6 text-neutral-500">{t.emptyInbox}</p>
      )}
      <ul className="divide-y rounded-lg border border-neutral-200 bg-white">
        {items.map((item) => (
          <li
            key={item.id}
            className="flex flex-wrap items-center justify-between gap-2 p-4"
          >
            <Link
              className={`min-w-0 hover:text-neutral-900 ${item.read_at ? "text-neutral-600" : "font-semibold"}`}
              href={`/t/${treeId}/discussions/${item.discussion_id}`}
              onClick={() => void read(item.id)}
            >
              {t[`${item.kind}Event` as "replyEvent"] ?? t.discussion}
              {item.actor_name ? ` · ${item.actor_name}` : ""}
              {item.person_name ? ` · ${item.person_name}` : ""}
              <span className="ml-2 text-xs">
                {item.read_at ? "" : `• ${t.unread}`}
              </span>
              {item.excerpt && (
                <span className="mt-1 block text-sm font-normal">
                  {item.excerpt}
                </span>
              )}
              <time
                className="mt-1 block text-xs font-normal"
                dateTime={item.created_at}
              >
                {new Date(item.created_at).toLocaleString()}
              </time>
            </Link>
            {!item.read_at && (
              <button
                disabled={busy}
                className="rounded border border-neutral-300 px-3 py-2 text-xs"
                onClick={() => void read(item.id)}
              >
                {t.markRead}
              </button>
            )}
          </li>
        ))}
      </ul>
      {hasMore && items.length >= 50 && (
        <button
          disabled={busy}
          className="rounded border border-neutral-300 px-3 py-2"
          onClick={() => void more()}
        >
          {t.more}
        </button>
      )}
    </main>
  );
}
