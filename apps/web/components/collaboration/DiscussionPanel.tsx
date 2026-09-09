"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { collaboration } from "@/lib/collaboration/client";
import type { Discussion, Member, Post } from "@/lib/collaboration/types";
import { useCollaboration, useCollaborationLabels } from "./Provider";
const button =
  "rounded-md border border-neutral-300 px-3 py-2 text-sm hover:bg-neutral-50 disabled:opacity-50";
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
  return (
    <main className="mx-auto max-w-3xl space-y-5 p-4 sm:p-6">
      <Link className="text-sm underline" href={`/t/${treeId}/changes`}>
        {t.history}
      </Link>
      <h1 className="text-2xl font-semibold">{t.discussion}</h1>
      {error && (
        <div role="alert" className="rounded border border-red-200 p-3 text-sm">
          {t[error as "error"] ?? t.error}
          <button
            className={`${button} ml-2`}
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
        <p role="status">{error ? "" : t.loading}</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-neutral-100 px-3 py-1 text-sm">
              {data.resolved ? t.resolved : t.open}
            </span>
            {data.canResolve && (
              <button
                disabled={busy}
                className={button}
                onClick={async () => {
                  if (await act("resolve", { resolved: !data.resolved }))
                    await refresh();
                }}
              >
                {data.resolved ? t.reopen : t.resolve}
              </button>
            )}
            <button
              disabled={busy}
              className={button}
              onClick={async () => {
                if (await act("subscribe", { muted: !data.muted }))
                  await refresh();
              }}
            >
              {data.muted ? t.unmute : t.mute}
            </button>
          </div>
          <details
            open
            className="rounded-lg border border-neutral-200 bg-white p-4"
          >
            <summary className="cursor-pointer font-medium">
              {t.changes} ({data.changes.length})
            </summary>
            <ul className="mt-3 space-y-2">
              {data.changes.map((c) => (
                <li key={c.id} className="text-sm">
                  <Link
                    className="underline"
                    href={`/t/${treeId}/changes${c.personId ? `?person=${c.personId}` : ""}#change-${c.id}`}
                  >
                    {c.actorName ?? t.member} ·{" "}
                    {t[`${c.action}Action` as "updateAction"] ?? c.action} ·{" "}
                    {c.personName ?? t.changes}
                    {c.relatedPersonName ? ` ↔ ${c.relatedPersonName}` : ""}
                  </Link>
                  <time
                    className="ml-2 text-xs text-neutral-500"
                    dateTime={c.createdAt}
                  >
                    {new Date(c.createdAt).toLocaleString()}
                  </time>
                  {c.recoveryState && (
                    <span className="ml-2 rounded bg-neutral-100 px-2 py-1 text-xs">
                      {t[c.recoveryState]}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </details>
          <ol className="space-y-3">
            {data.posts.map((p) => (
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
            <p className="text-sm text-neutral-500">{t.emptyDiscussion}</p>
          )}
          {hasMore && (
            <button
              disabled={busy}
              className={button}
              onClick={() => void more()}
            >
              {t.more}
            </button>
          )}
          <form
            onSubmit={send}
            className="space-y-3 rounded-lg border border-neutral-200 bg-white p-4"
          >
            <h2 className="font-medium">{explain ? t.addendum : t.reply}</h2>
            {data.canExplain && (
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={explain}
                  onChange={(e) => setExplain(e.target.checked)}
                />
                {t.addendum}
              </label>
            )}
            <label className="block text-sm">
              {explain ? t.explanation : t.reply}
              <textarea
                required={!sourceUrl}
                maxLength={4000}
                rows={4}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                className="mt-1 w-full rounded border border-neutral-300 p-2"
              />
            </label>
            <label className="block text-sm">
              {t.source}
              <input
                type="url"
                maxLength={2000}
                value={sourceUrl}
                onChange={(e) => setSource(e.target.value)}
                className="mt-1 w-full rounded border border-neutral-300 p-2"
              />
            </label>
            <label className="block text-sm">
              {t.mention}
              <select
                value=""
                className="ml-2 max-w-full rounded border border-neutral-300 p-2"
                onChange={(e) => {
                  if (e.target.value)
                    setMentions([...mentions, e.target.value]);
                }}
              >
                <option value="">@</option>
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
            <div className="flex flex-wrap gap-2">
              {mentions.map((id) => (
                <button
                  key={id}
                  type="button"
                  aria-label={`${t.removeMention}: ${members.find((m) => m.id === id)?.name}`}
                  onClick={() => setMentions(mentions.filter((m) => m !== id))}
                  className={button}
                >
                  @{members.find((m) => m.id === id)?.name} ×
                </button>
              ))}
            </div>
            <button
              className={`${button} bg-neutral-900 text-white hover:bg-neutral-700`}
              disabled={busy || (!body.trim() && !sourceUrl)}
            >
              {busy ? t.saving : explain ? t.save : t.send}
            </button>
          </form>
        </>
      )}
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
  const own = p.author_id === userId;
  return (
    <li className="rounded-lg border border-neutral-200 bg-white p-4">
      <div className="mb-2 flex flex-wrap gap-2 text-xs text-neutral-500">
        <strong className="text-neutral-900">
          {p.author_name ?? t.member}
        </strong>
        <time dateTime={p.created_at}>
          {new Date(p.created_at).toLocaleString()}
        </time>
        {p.kind === "explanation" && <span>{t.explanation}</span>}
        {p.edited_at && <span>{t.edited}</span>}
      </div>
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
            className="w-full rounded border border-neutral-300 p-2"
            value={body}
            maxLength={4000}
            required={!sourceUrl}
            rows={3}
            onChange={(e) => setBody(e.target.value)}
          />
          <label className="my-2 block text-sm">
            {t.source}
            <input
              type="url"
              className="mt-1 w-full rounded border border-neutral-300 p-2"
              maxLength={2000}
              value={sourceUrl}
              onChange={(e) => setSourceUrl(e.target.value)}
            />
          </label>
          <button disabled={busy} className={button}>
            {t.save}
          </button>
          <button
            type="button"
            className={button}
            onClick={() => setEditing(false)}
          >
            {t.cancel}
          </button>
        </form>
      ) : (
        <>
          <p className="whitespace-pre-wrap break-words text-sm">
            <SafeText text={p.body} />
          </p>
          {p.source_url && (
            <a
              className="mt-2 block text-sm underline"
              href={p.source_url}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t.sourceLink}
            </a>
          )}
          <div className="mt-2 flex flex-wrap gap-2 text-xs">
            {p.mentions.map((id) => (
              <span key={id}>
                @{members.find((m) => m.id === id)?.name ?? t.member}
              </span>
            ))}
          </div>
          {p.kind === "reply" && (
            <div className="mt-2 flex gap-2">
              {own && (
                <button
                  disabled={busy}
                  className={button}
                  onClick={() => setEditing(true)}
                >
                  {t.edit}
                </button>
              )}
              {(own || canModerate) && (
                <button
                  disabled={busy}
                  className={button}
                  onClick={() => void action("removePost", { postId: p.id })}
                >
                  {t.remove}
                </button>
              )}
            </div>
          )}
        </>
      )}
    </li>
  );
}
