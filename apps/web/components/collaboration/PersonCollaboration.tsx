"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { collaboration } from "@/lib/collaboration/client";
import { useCollaboration, useCollaborationLabels } from "./Provider";
import { Icon, quietButton, Time } from "./Primitives";
type Item = { id: string; resolved: boolean; created_at: string };
export function PersonCollaboration({
  treeId,
  personId,
  compact = false,
}: {
  treeId: string;
  personId: string;
  compact?: boolean;
}) {
  const enabled = useCollaboration();
  const t = useCollaborationLabels();
  const [following, setFollowing] = useState(false);
  const [followError, setFollowError] = useState(false);
  const [items, setItems] = useState<Item[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  useEffect(() => {
    if (!enabled || compact) return;
    let live = true;
    collaboration<boolean>(treeId, "following", { personId })
      .then((v) => {
        if (live) setFollowing(v);
      })
      .catch(() => {
        if (live) setFollowError(true);
      });
    return () => {
      live = false;
    };
  }, [treeId, personId, enabled, compact]);
  if (!enabled) return null;
  async function load(more = false) {
    setBusy(true);
    setError(false);
    try {
      const last = more ? items.at(-1) : undefined;
      const next = await collaboration<Item[]>(treeId, "person", {
        personId,
        beforeTime: last?.created_at,
        beforeId: last?.id,
      });
      setItems(more ? [...items, ...next] : next);
      setHasMore(next.length === 50);
      setLoaded(true);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  async function follow() {
    setBusy(true);
    setFollowError(false);
    try {
      setFollowing(
        await collaboration<boolean>(treeId, "follow", {
          personId,
          following: !following,
        }),
      );
    } catch {
      setFollowError(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className={
        compact
          ? "mt-2 text-xs"
          : "border-t border-neutral-100 px-4 py-5 text-sm"
      }
    >
      {!compact && (
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h3 className="font-medium text-neutral-800">{t.digest}</h3>
            <p className="mt-1 max-w-xs text-xs leading-relaxed text-neutral-500">
              {following ? t.followActiveHint : t.followHint}
            </p>
          </div>
          <button
            className={`${quietButton} shrink-0 !text-xs ${following ? "bg-neutral-50 !text-neutral-800" : "border border-neutral-200"}`}
            disabled={busy}
            aria-label={following ? t.unfollow : t.follow}
            aria-pressed={following}
            onClick={() => void follow()}
          >
            <Icon name={following ? "check" : "plus"} className="h-3.5 w-3.5" />
            {following ? t.following : t.followShort}
          </button>
        </div>
      )}
      {followError && (
        <p
          role="alert"
          className="mb-3 rounded-lg bg-red-50 p-2 text-xs text-red-700"
        >
          {t.error}
        </p>
      )}
      <details
        className="group/person"
        onToggle={(e) => {
          if (e.currentTarget.open && !loaded && !busy) void load();
        }}
      >
        <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 text-neutral-600 [&::-webkit-details-marker]:hidden">
          <Icon name="chat" className="h-4 w-4" />
          <span className="flex-1 text-xs font-medium">{t.discussions}</span>
          {loaded && items.length > 0 && (
            <span className="text-xs text-neutral-500">{items.length}</span>
          )}
          <Icon
            name="chevron"
            className="h-3 w-3 text-neutral-500 group-open/person:rotate-90"
          />
        </summary>
        {busy && (
          <p className="py-2 text-xs text-neutral-500" role="status">
            {t.loading}
          </p>
        )}
        {error && (
          <p role="alert" className="py-2 text-xs text-red-700">
            {t.error}
            <button className="ml-2 underline" onClick={() => void load()}>
              {t.retry}
            </button>
          </p>
        )}
        {loaded && items.length === 0 && (
          <div className="rounded-md bg-neutral-50 p-3">
            <p className="text-xs font-medium text-neutral-600">
              {t.noDiscussions}
            </p>
            <p className="mt-1 text-xs leading-relaxed text-neutral-500">
              {t.discussionsHint}
            </p>
          </div>
        )}
        <ul className="divide-y divide-neutral-100">
          {items.map((d) => (
            <li key={d.id}>
              <Link
                className="flex min-h-12 items-center justify-between gap-2 rounded-lg px-2 py-2 hover:bg-neutral-50"
                href={`/t/${treeId}/discussions/${d.id}`}
              >
                <span className="flex min-w-0 flex-col gap-1">
                  <span
                    className={`text-xs font-medium ${d.resolved ? "text-neutral-700" : "text-neutral-700"}`}
                  >
                    {d.resolved ? t.resolved : t.discussion}
                  </span>
                  <Time value={d.created_at} />
                </span>
                <Icon name="chevron" className="h-3 w-3 text-neutral-500" />
              </Link>
            </li>
          ))}
        </ul>
        {hasMore && (
          <button
            disabled={busy}
            className={`${quietButton} mt-2 w-full !text-xs`}
            onClick={() => void load(true)}
          >
            {t.more}
          </button>
        )}
      </details>
    </section>
  );
}
