"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { collaboration } from "@/lib/collaboration/client";
import type { Inbox as InboxData } from "@/lib/collaboration/types";
import { useCollaboration, useCollaborationLabels } from "./Provider";
import {
  Avatar,
  EmptyState,
  Icon,
  Loading,
  quietButton,
  Time,
} from "./Primitives";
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
      className="inline-flex min-h-10 items-center gap-1.5 rounded-xl px-2 py-2 text-sm hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-emerald-700"
      aria-label={`${t.inbox}${data && !error ? `, ${data.unread} ${t.unread}` : ""}`}
    >
      <Icon name="inbox" />
      {t.inbox}
      {!!data?.unread && !error && (
        <span className="ml-1 rounded-full bg-emerald-800 px-1.5 py-0.5 text-xs text-white">
          {data.unread}
        </span>
      )}
    </Link>
  );
}
export function Inbox({ treeId }: { treeId: string }) {
  const { enabled, data, setData, error, reload } = useInbox(treeId);
  const t = useCollaborationLabels();
  const [filter, setFilter] = useState<"all" | "unread">("all");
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
  const visible = filter === "unread" ? items.filter((x) => !x.read_at) : items;
  if (!enabled) return <p className="p-6">{t.unavailable}</p>;
  return (
    <main className="min-h-full bg-stone-50/60 px-4 py-8 sm:px-8 sm:py-12">
      <div className="mx-auto max-w-5xl">
        <header className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-emerald-800">
              {t.digest}
            </p>
            <h1 className="text-3xl font-semibold tracking-tight text-neutral-950 sm:text-4xl">
              {t.inbox}
            </h1>
            <p className="mt-3 max-w-lg text-sm leading-relaxed text-neutral-500">
              {t.inboxIntro}
            </p>
          </div>
          {!!data?.unread && (
            <button
              className={quietButton}
              disabled={busy}
              onClick={() => void read()}
            >
              <Icon name="check" />
              {t.markAllRead}
            </button>
          )}
        </header>
        <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_240px]">
          <section aria-label={t.inbox} className="min-w-0">
            <div className="mb-4 flex gap-1" role="group" aria-label={t.inbox}>
              {(["all", "unread"] as const).map((v) => (
                <button
                  key={v}
                  aria-pressed={filter === v}
                  onClick={() => setFilter(v)}
                  className={`min-h-10 rounded-full px-4 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-emerald-700 ${filter === v ? "bg-emerald-900 text-white" : "text-neutral-500 hover:bg-neutral-100"}`}
                >
                  {v === "all" ? t.allUpdates : t.unreadTab}
                  {v === "unread" && !!data?.unread && (
                    <span className="ml-2 text-xs tabular-nums">
                      {data.unread}
                    </span>
                  )}
                </button>
              ))}
            </div>
            {(error || writeError) && (
              <div
                role="alert"
                className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800"
              >
                {t.error}
                <button
                  className={quietButton}
                  onClick={() => {
                    setWriteError(false);
                    void reload();
                  }}
                >
                  {t.retry}
                </button>
              </div>
            )}
            {!data && !error && <Loading label={t.loading} />}
            {data && (
              <div className="overflow-hidden rounded-2xl border border-neutral-200/80 bg-white shadow-sm">
                {visible.length === 0 ? (
                  <EmptyState title={t.caughtUp}>
                    <p>{filter === "unread" ? t.noUnread : t.emptyInbox}</p>
                    <Link
                      className={`${quietButton} mt-4 !text-emerald-800`}
                      href={`/t/${treeId}/changes`}
                    >
                      {t.viewHistory}
                      <Icon name="chevron" />
                    </Link>
                  </EmptyState>
                ) : (
                  <ul className="divide-y divide-neutral-100">
                    {visible.map((item) => (
                      <li
                        key={item.id}
                        className={`relative flex items-start gap-1 p-2 ${item.read_at ? "" : "bg-emerald-50/30"}`}
                      >
                        {!item.read_at && (
                          <span
                            className="absolute left-0 top-6 h-8 w-0.5 rounded-r bg-emerald-700"
                            aria-label={t.unreadAccessible}
                          />
                        )}
                        <Link
                          className="flex min-w-0 flex-1 gap-3 rounded-xl p-3 hover:bg-neutral-50 focus-visible:outline-2 focus-visible:outline-emerald-700 sm:p-4"
                          href={`/t/${treeId}/discussions/${item.discussion_id}`}
                          onClick={() => void read(item.id)}
                        >
                          <Avatar name={item.actor_name ?? t.member} />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              <span
                                className={`text-sm text-neutral-900 ${item.read_at ? "font-medium" : "font-semibold"}`}
                              >
                                {item.actor_name ?? t.member}
                              </span>
                              <span className="text-xs text-neutral-500">
                                {t[`${item.kind}Event` as "replyEvent"] ??
                                  t.discussion}
                              </span>
                            </div>
                            <p className="mt-1 break-words text-sm font-medium text-neutral-700">
                              {item.person_name ?? t.conversationTitle}
                            </p>
                            {item.excerpt && (
                              <p className="mt-1.5 line-clamp-2 break-words text-sm leading-relaxed text-neutral-500">
                                {item.excerpt}
                              </p>
                            )}
                            <div className="mt-2 flex flex-wrap items-center gap-2">
                              <Time value={item.created_at} />
                              {item.resolved && (
                                <span className="inline-flex items-center gap-1 text-xs text-emerald-700">
                                  <Icon name="check" className="h-3 w-3" />
                                  {t.resolved}
                                </span>
                              )}
                            </div>
                          </div>
                        </Link>
                        {!item.read_at && (
                          <button
                            disabled={busy}
                            className={`${quietButton} mt-2 !px-2`}
                            title={t.markRead}
                            aria-label={t.markRead}
                            onClick={() => void read(item.id)}
                          >
                            <Icon name="check" />
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            {hasMore && items.length >= 50 && (
              <button
                disabled={busy}
                className={`${quietButton} mt-4 w-full`}
                onClick={() => void more()}
              >
                {busy ? t.loading : t.more}
              </button>
            )}
          </section>
          <aside className="rounded-2xl bg-stone-100/70 p-6 lg:mt-14">
            <Icon name="chat" className="mb-4 h-6 w-6 text-emerald-800" />
            <h2 className="text-sm font-semibold text-neutral-800">
              {t.inboxGuide}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-neutral-500">
              {t.inboxGuideBody}
            </p>
            <Link
              className="mt-4 inline-flex min-h-10 items-center gap-2 text-sm font-medium text-emerald-800 hover:underline"
              href={`/t/${treeId}/changes`}
            >
              {t.viewHistory}
              <Icon name="chevron" />
            </Link>
          </aside>
        </div>
      </div>
    </main>
  );
}
