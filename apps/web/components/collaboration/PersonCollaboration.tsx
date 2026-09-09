"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { collaboration } from "@/lib/collaboration/client";
import { useCollaboration, useCollaborationLabels } from "./Provider";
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
        if (live) setError(true);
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
    try {
      setFollowing(
        await collaboration<boolean>(treeId, "follow", {
          personId,
          following: !following,
        }),
      );
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className={compact ? "mt-2 text-xs" : "border-t p-4 text-sm"}>
      {!compact && (
        <button
          className="mb-2 rounded border border-neutral-300 px-3 py-2"
          disabled={busy}
          onClick={() => void follow()}
        >
          {following ? t.unfollow : t.follow}
        </button>
      )}
      <details
        onToggle={(e) => {
          if (e.currentTarget.open && !loaded && !busy) void load();
        }}
      >
        <summary className="cursor-pointer font-medium">
          {t.discussions}
        </summary>
        {busy && <p role="status">{t.loading}</p>}
        {error && (
          <p role="alert">
            {t.error}
            <button className="ml-2 underline" onClick={() => void load()}>
              {t.retry}
            </button>
          </p>
        )}
        {loaded && items.length === 0 && (
          <p className="mt-2 text-neutral-500">{t.noDiscussions}</p>
        )}
        <ul className="mt-2 space-y-2">
          {items.map((d) => (
            <li key={d.id}>
              <Link
                className="underline"
                href={`/t/${treeId}/discussions/${d.id}`}
              >
                {d.resolved ? t.resolved : t.open} ·{" "}
                {new Date(d.created_at).toLocaleString()}
              </Link>
            </li>
          ))}
        </ul>
        {hasMore && (
          <button
            disabled={busy}
            className="mt-2 underline"
            onClick={() => void load(true)}
          >
            {t.more}
          </button>
        )}
      </details>
    </section>
  );
}
