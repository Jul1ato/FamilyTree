"use client";

import { useEffect, useMemo, useState } from "react";
import { useT } from "@/lib/i18n/context";
import { buildIndexes } from "@/lib/tree/indexes";
import type { TreePayload } from "@/lib/tree/types";
import { BranchShareForm } from "@/components/share/BranchShareForm";

// The members page's view-link pane: unlike the tree viewer, this page
// has no payload in memory, so mounting the form means fetching one
// first. Loads on mount rather than behind its own button — it only
// mounts at all once ShareAccessCard's "Link (no account)" tab is
// selected, which is already the user's one click of intent.
export function BranchShareCreate({
  treeId,
  showManageLink = true,
}: {
  treeId: string;
  showManageLink?: boolean;
}) {
  const t = useT();
  const [payload, setPayload] = useState<TreePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const indexes = useMemo(() => (payload ? buildIndexes(payload) : null), [payload]);

  // The retry button's own handler — an event handler, not an effect, so
  // resetting loading/failed synchronously here is unremarkable.
  async function load() {
    setLoading(true);
    setFailed(false);
    try {
      const res = await fetch(`/api/trees/${treeId}/payload?since=`, {
        cache: "no-store",
      });
      if (!res.ok) {
        setFailed(true);
        return;
      }
      const body = (await res.json()) as { payload: TreePayload };
      setPayload(body.payload);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }

  // The mount fetch is its own copy rather than a call to load(): state
  // already starts as {loading:true, failed:false}, so nothing needs
  // resetting before the first await — which keeps every setState call
  // here downstream of the fetch, not synchronous within the effect.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/trees/${treeId}/payload?since=`, {
          cache: "no-store",
        });
        if (cancelled) return;
        if (!res.ok) {
          setFailed(true);
          return;
        }
        const body = (await res.json()) as { payload: TreePayload };
        if (cancelled) return;
        setPayload(body.payload);
      } catch {
        if (!cancelled) setFailed(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [treeId]);

  if (loading) {
    return <p className="text-[13px] text-neutral-500">{t("shareBranchPersonsLoading")}</p>;
  }
  if (failed) {
    return (
      <div className="text-[13px] text-red-700">
        {t("shareBranchPersonsLoadFailed")}{" "}
        <button type="button" onClick={() => void load()} className="underline">
          {t("shareBranchButton")}
        </button>
      </div>
    );
  }
  if (!payload || !indexes) return null;

  return (
    <BranchShareForm
      treeId={treeId}
      persons={payload.persons}
      indexes={indexes}
      initialRootId={null}
      showManageLink={showManageLink}
    />
  );
}
