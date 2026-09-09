"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { collaboration } from "@/lib/collaboration/client";
import type { Discussion, Member, Post } from "@/lib/collaboration/types";
import { useCollaboration, useCollaborationLabels } from "./Provider";
import {
  Avatar,
  EmptyState,
  Icon,
  inputClass,
  Loading,
  primaryButton,
  quietButton,
  Time,
} from "./Primitives";
const button = quietButton;
export function SafeText({ text }: { text: string }) {
  return (
    <>
      {text.split(/(https?:\/\/[^\s<>]+)/g).map((part, i) =>
        /^https?:\/\//.test(part) ? (
          <a
            key={i}
            href={part}
            target="_blank"
            rel="noopener noreferrer"
            className="underline break-all"
          >
            {part}
          </a>
        ) : (
          part
        ),
      )}
    </>
  );
}
export function DiscussionPanel({
  treeId,
  discussionId,
}: {
  treeId: string;
  discussionId: string;
}) {
  const enabled = useCollaboration();
  const t = useCollaborationLabels();
  const [data, setData] = useState<Discussion | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [body, setBody] = useState("");
  const [sourceUrl, setSource] = useState("");
  const [mentions, setMentions] = useState<string[]>([]);
  const [explain, setExplain] = useState(false);
  const [showSource, setShowSource] = useState(false);
  const [showMentions, setShowMentions] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const request = useRef(new Map<string, string>());
  const reload = useCallback(async () => {
    const next = await collaboration<Discussion>(treeId, "discussion", {
      discussionId,
    });
    setData(next);
    setHasMore(next.posts.length === 50);
  }, [treeId, discussionId]);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    Promise.all([
      collaboration<Discussion>(treeId, "discussion", { discussionId }),
      collaboration<Member[]>(treeId, "members", { discussionId }),
    ])
      .then(([d, m]) => {
        if (alive) {
          setData(d);
          setMembers(m);
          setHasMore(d.posts.length === 50);
        }
      })
      .catch(() => {
        if (alive) setError("unavailable");
      });
    return () => {
      alive = false;
    };
  }, [treeId, discussionId, enabled]);
  useEffect(() => {
    if (!enabled) return;
    const focus = () => {
      void reload().catch(() => {
        setData(null);
        setError("unavailable");
      });
    };
    window.addEventListener("focus", focus);
    return () => window.removeEventListener("focus", focus);
  }, [enabled, reload]);
  async function act(action: string, values: Record<string, unknown>) {
    setBusy(true);
    setError("");
    const key = JSON.stringify([action, values]);
    if (!request.current.has(key))
      request.current.set(key, crypto.randomUUID());
    try {
      await collaboration(treeId, action, {
        ...values,
        discussionId: data?.id ?? discussionId,
        requestId: request.current.get(key),
      });
      request.current.delete(key);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "error");
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function refresh() {
    try {
      await reload();
    } catch {
      setData(null);
      setError("unavailable");
    }
  }
  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (
      await act(explain ? "explain" : "post", { body, sourceUrl, mentions })
    ) {
      setBody("");
      setSource("");
      setMentions([]);
      await refresh();
    }
  }
  async function more() {
    if (!data) return;
    setBusy(true);
    try {
      const last = data.posts.at(-1);
      const next = await collaboration<Discussion>(treeId, "discussion", {
        discussionId: data.id,
        beforeTime: last?.created_at,
        beforeId: last?.id,
      });
      setData({
        ...next,
        posts: [
          ...data.posts,
          ...next.posts.filter(
            (p) => !data.posts.some((old) => old.id === p.id),
          ),
        ],
      });
      setHasMore(next.posts.length === 50);
    } catch {
      setError("error");
    } finally {
      setBusy(false);
    }
  }
  if (!enabled) return <p className="p-6">{t.unavailable}</p>;
  const subject =
    data?.changes.length === 1 ? data.changes[0].personName : null;
  return (
    <main className="min-h-full bg-stone-50/60 px-4 py-6 sm:px-8 sm:py-10">
      <div className="mx-auto max-w-2xl">
        <Link
          className={`${quietButton} -ml-3 mb-5`}
          href={`/t/${treeId}/changes`}
        >
          <Icon name="arrow" />
          {t.viewHistory}
        </Link>
        <header className="mb-7">
          <div className="mb-3 flex items-center gap-3">
            <span className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald-800">
              {t.discussion}
            </span>
            {data?.resolved && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100/70 px-2.5 py-1 text-xs font-medium text-emerald-800">
                <Icon name="check" className="h-3 w-3" />
                {t.resolved}
              </span>
            )}
          </div>
          <h1 className="break-words text-3xl font-semibold tracking-tight text-neutral-950">
            {subject ??
              (data && data.changes.length > 1
                ? `${data.changes.length} ${t.groupedCount}`
                : t.conversationTitle)}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-neutral-500">
            {t.conversationIntro}
          </p>
        </header>
        {error && (
          <div
            role="alert"
            className="mb-5 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800"
          >
            {t[error as "error"] ?? t.error}
            <button
              className={button}
              onClick={() => {
                setError("");
                void refresh();
              }}
            >
              {t.retry}
            </button>
          </div>
        )}
        {!data ? (
          !error && <Loading label={t.loading} />
        ) : (
          <>
            <details className="group/changes mb-6 rounded-2xl border border-neutral-200/80 bg-white">
              <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 px-4 py-3 text-sm [&::-webkit-details-marker]:hidden">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-stone-100 text-stone-500">
                  <Icon name="group" />
                </span>
                <span className="min-w-0 flex-1 font-medium text-neutral-700">
                  {t.changes}
                  <span className="ml-2 font-normal text-neutral-500">
                    {data.changes.length}
                  </span>
                  <span className="mt-0.5 block truncate text-xs font-normal text-neutral-500">
                    {[
                      ...new Set(
                        data.changes.map((c) => c.personName).filter(Boolean),
                      ),
                    ].join(", ")}
                  </span>
                </span>
                <Icon
                  name="chevron"
                  className="h-4 w-4 text-neutral-500 group-open/changes:rotate-90"
                />
              </summary>
              <ul className="divide-y divide-neutral-100 border-t border-neutral-100 px-4">
                {data.changes.map((c) => (
                  <li key={c.id} className="py-3 text-sm">
                    <Link
                      className="font-medium text-neutral-800 hover:text-emerald-800 hover:underline"
                      href={`/t/${treeId}/changes${c.personId ? `?person=${c.personId}` : ""}#change-${c.id}`}
                    >
                      {c.actorName ?? t.member}{" "}
                      {t[`${c.action}Action` as "updateAction"] ?? c.action} ·{" "}
                      {c.personName ?? t.changes}
                      {c.relatedPersonName ? ` ↔ ${c.relatedPersonName}` : ""}
                    </Link>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2">
                      <Time value={c.createdAt} />
                      {c.recoveryState && (
                        <span className="rounded-md bg-stone-100 px-2 py-0.5 text-xs text-stone-600">
                          {t[c.recoveryState]}
                        </span>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </details>
            <div className="mb-5 flex flex-wrap items-center justify-between gap-1 border-b border-neutral-200/70 pb-3">
              <h2 className="text-sm font-semibold text-neutral-700">
                {t.discussion}
              </h2>
              <div className="flex flex-wrap items-center gap-1">
                <button
                  disabled={busy}
                  className={button}
                  aria-pressed={data.muted}
                  onClick={async () => {
                    if (await act("subscribe", { muted: !data.muted }))
                      await refresh();
                  }}
                >
                  <Icon name="bell" />
                  {data.muted ? t.unmute : t.mute}
                </button>
                {data.canResolve && (
                  <button
                    disabled={busy}
                    className={`${button} !text-emerald-800`}
                    onClick={async () => {
                      if (await act("resolve", { resolved: !data.resolved }))
                        await refresh();
                    }}
                  >
                    <Icon name="check" />
                    {data.resolved ? t.reopen : t.resolve}
                  </button>
                )}
              </div>
            </div>
            {hasMore && (
              <button
                disabled={busy}
                className={`${button} mb-4 w-full`}
                onClick={() => void more()}
              >
                {busy ? t.loading : t.more}
              </button>
            )}
            <ol className="space-y-5">
              {[...data.posts].reverse().map((p) => (
                <PostCard
                  key={`${p.id}:${p.edited_at}`}
                  post={p}
                  members={members}
                  userId={data.userId}
                  canModerate={data.canModerate}
                  busy={busy}
                  action={async (action, values) => {
                    const ok = await act(action, values);
                    if (ok) await refresh();
                    return ok;
                  }}
                />
              ))}
            </ol>
            {data.posts.length === 0 && (
              <EmptyState title={t.startConversation}>
                <p>{t.emptyDiscussion}</p>
              </EmptyState>
            )}
            <form
              onSubmit={send}
              className="mt-7 rounded-2xl border border-neutral-200 bg-white shadow-sm focus-within:border-emerald-700/40 focus-within:ring-2 focus-within:ring-emerald-700/5"
            >
              {data.canExplain && (
                <div
                  className="flex flex-wrap gap-1 border-b border-neutral-100 px-3 pt-3 pb-2"
                  role="group"
                  aria-label={t.discussion}
                >
                  {[false, true].map((mode) => (
                    <button
                      key={String(mode)}
                      type="button"
                      aria-pressed={explain === mode}
                      disabled={busy}
                      onClick={() => setExplain(mode)}
                      className={`min-h-9 rounded-lg px-3 py-1.5 text-xs font-medium ${explain === mode ? "bg-emerald-50 text-emerald-800" : "text-neutral-500 hover:bg-neutral-50"}`}
                    >
                      {mode ? t.explanationMode : t.reply}
                    </button>
                  ))}
                </div>
              )}
              <label className="block px-4 pt-4">
                <span className="sr-only">
                  {explain ? t.explanation : t.reply}
                </span>
                <textarea
                  required={!sourceUrl}
                  disabled={busy}
                  maxLength={4000}
                  rows={3}
                  value={body}
                  placeholder={
                    explain ? t.explanationPlaceholder : t.replyPlaceholder
                  }
                  onChange={(e) => setBody(e.target.value)}
                  className="block w-full resize-y border-0 bg-transparent text-sm leading-relaxed text-neutral-800 placeholder:text-neutral-500 focus:outline-none"
                />
              </label>
              {(showSource || sourceUrl) && (
                <label className="mx-4 mb-3 block">
                  <span className="mb-1.5 block text-xs font-medium text-neutral-500">
                    {t.source}
                  </span>
                  <input
                    type="url"
                    disabled={busy}
                    maxLength={2000}
                    value={sourceUrl}
                    onChange={(e) => setSource(e.target.value)}
                    placeholder={t.sourcePlaceholder}
                    className={inputClass}
                  />
                </label>
              )}
              {showMentions && (
                <label className="mx-4 mb-3 block">
                  <span className="mb-1.5 block text-xs font-medium text-neutral-500">
                    {t.mention}
                  </span>
                  <select
                    disabled={busy}
                    value=""
                    className={inputClass}
                    onChange={(e) => {
                      if (e.target.value) {
                        setMentions([...mentions, e.target.value]);
                        setShowMentions(false);
                      }
                    }}
                  >
                    <option value="">{t.notifyMember}</option>
                    {members
                      .filter(
                        (m) => m.id !== data.userId && !mentions.includes(m.id),
                      )
                      .map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                  </select>
                </label>
              )}
              {!!mentions.length && (
                <div className="mx-4 mb-3 flex flex-wrap gap-2">
                  {mentions.map((id) => (
                    <button
                      key={id}
                      type="button"
                      disabled={busy}
                      aria-label={`${t.removeMention}: ${members.find((m) => m.id === id)?.name}`}
                      onClick={() =>
                        setMentions(mentions.filter((m) => m !== id))
                      }
                      className="inline-flex min-h-8 items-center gap-2 rounded-full bg-emerald-50 px-3 text-xs font-medium text-emerald-800"
                    >
                      @{members.find((m) => m.id === id)?.name}
                      <Icon name="close" className="h-3 w-3" />
                    </button>
                  ))}
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-neutral-100 p-2 sm:p-3">
                <div className="flex items-center">
                  <button
                    type="button"
                    disabled={busy}
                    className={`${quietButton} !px-2.5`}
                    aria-expanded={showSource}
                    onClick={() => setShowSource(!showSource)}
                    title={t.addSource}
                    aria-label={t.addSource}
                  >
                    <Icon name="link" />
                    <span className="hidden sm:inline">{t.addSource}</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    className={`${quietButton} !px-2.5`}
                    aria-expanded={showMentions}
                    onClick={() => setShowMentions(!showMentions)}
                    title={t.mention}
                    aria-label={t.mention}
                  >
                    <span aria-hidden="true" className="text-base">
                      @
                    </span>
                    <span className="hidden sm:inline">{t.mention}</span>
                  </button>
                </div>
                <button
                  className={primaryButton}
                  disabled={busy || (!body.trim() && !sourceUrl)}
                >
                  {busy ? t.saving : explain ? t.save : t.send}
                  <Icon name="send" />
                </button>
              </div>
            </form>
            <p className="mt-3 px-1 pb-6 text-xs leading-relaxed text-neutral-500">
              {data.resolved
                ? t.resolvedHint
                : explain
                  ? t.explanationHint
                  : t.replyHint}
            </p>
          </>
        )}
      </div>
    </main>
  );
}

function PostCard({
  post: p,
  members,
  userId,
  canModerate,
  busy,
  action,
}: {
  post: Post;
  members: Member[];
  userId: string;
  canModerate: boolean;
  busy: boolean;
  action: (a: string, v: Record<string, unknown>) => Promise<boolean>;
}) {
  const t = useCollaborationLabels();
  const [editing, setEditing] = useState(false);
  const [body, setBody] = useState(p.body);
  const [sourceUrl, setSourceUrl] = useState(p.source_url ?? "");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const own = p.author_id === userId;
  return (
    <li className="flex gap-3">
      <Avatar name={p.author_name ?? t.member} />
      <article
        className={`min-w-0 flex-1 rounded-2xl border p-4 ${p.kind === "explanation" ? "border-emerald-100 bg-emerald-50/60" : "border-neutral-200/70 bg-white"}`}
      >
        <header className="mb-3 flex items-start justify-between gap-2">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <strong className="text-sm font-semibold text-neutral-800">
              {p.author_name ?? t.member}
            </strong>
            <Time value={p.created_at} />
            {p.kind === "explanation" && (
              <span className="rounded-full bg-emerald-100/70 px-2 py-0.5 text-[11px] font-medium text-emerald-800">
                {t.explanation}
              </span>
            )}
            {p.edited_at && (
              <span className="text-xs text-neutral-500">{t.edited}</span>
            )}
          </div>
          {!p.removed_at &&
            p.kind === "reply" &&
            (own || canModerate) &&
            !editing && (
              <details className="relative shrink-0">
                <summary
                  aria-label={t.postOptions}
                  className="flex h-8 w-8 cursor-pointer list-none items-center justify-center rounded-lg text-neutral-500 hover:bg-neutral-100 [&::-webkit-details-marker]:hidden"
                >
                  <Icon name="more" />
                </summary>
                <div className="absolute right-0 z-10 mt-1 w-36 rounded-xl border border-neutral-200 bg-white p-1 shadow-lg">
                  {own && (
                    <button
                      disabled={busy}
                      className={`${button} w-full !justify-start`}
                      onClick={(e) => {
                        e.currentTarget
                          .closest("details")
                          ?.removeAttribute("open");
                        setEditing(true);
                      }}
                    >
                      {t.edit}
                    </button>
                  )}
                  <button
                    disabled={busy}
                    className={`${button} w-full !justify-start !text-red-700`}
                    onClick={(e) => {
                      e.currentTarget
                        .closest("details")
                        ?.removeAttribute("open");
                      setConfirmRemove(true);
                    }}
                  >
                    {t.remove}
                  </button>
                </div>
              </details>
            )}
        </header>
        {p.removed_at ? (
          <p className="text-sm italic text-neutral-500">{t.removed}</p>
        ) : editing ? (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (await action("editPost", { postId: p.id, body, sourceUrl }))
                setEditing(false);
            }}
          >
            <textarea
              aria-label={t.reply}
              className={inputClass}
              disabled={busy}
              value={body}
              maxLength={4000}
              required={!sourceUrl}
              rows={3}
              onChange={(e) => setBody(e.target.value)}
            />
            <label className="my-2 block text-xs text-neutral-500">
              {t.source}
              <input
                type="url"
                disabled={busy}
                className={`${inputClass} mt-1`}
                maxLength={2000}
                value={sourceUrl}
                onChange={(e) => setSourceUrl(e.target.value)}
              />
            </label>
            <div className="mt-3 flex gap-2">
              <button disabled={busy} className={primaryButton}>
                {t.save}
              </button>
              <button
                disabled={busy}
                type="button"
                className={button}
                onClick={() => {
                  setBody(p.body);
                  setSourceUrl(p.source_url ?? "");
                  setEditing(false);
                }}
              >
                {t.cancel}
              </button>
            </div>
          </form>
        ) : (
          <>
            <p className="whitespace-pre-wrap break-words text-sm leading-7 text-neutral-700">
              <SafeText text={p.body} />
            </p>
            {p.source_url && (
              <a
                className="mt-3 inline-flex min-h-8 items-center gap-2 text-xs font-medium text-emerald-800 hover:underline"
                href={p.source_url}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Icon name="link" className="h-3.5 w-3.5" />
                {t.sourceLink}
              </a>
            )}
            {!!p.mentions.length && (
              <div className="mt-2 flex flex-wrap gap-2 text-xs text-emerald-800">
                {p.mentions.map((id) => (
                  <span key={id}>
                    @{members.find((m) => m.id === id)?.name ?? t.member}
                  </span>
                ))}
              </div>
            )}
            {confirmRemove && (
              <div className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">
                <p>{t.removeConfirm}</p>
                <div className="mt-2 flex gap-2">
                  <button
                    disabled={busy}
                    className={`${button} !text-red-700`}
                    onClick={() => void action("removePost", { postId: p.id })}
                  >
                    {t.remove}
                  </button>
                  <button
                    className={button}
                    onClick={() => setConfirmRemove(false)}
                  >
                    {t.cancel}
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </article>
    </li>
  );
}
