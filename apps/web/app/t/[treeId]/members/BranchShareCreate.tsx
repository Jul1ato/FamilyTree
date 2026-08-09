"use client";

import { useMemo, useState } from "react";
import { useT } from "@/lib/i18n/context";
import { buildIndexes } from "@/lib/tree/indexes";
import type { TreePayload } from "@/lib/tree/types";
import { BranchShareForm } from "@/components/share/BranchShareForm";

// Collapsed by default: expanding is what pays for the payload fetch, so
// a visit to this page that never touches branch links stays cheap. Once
// expanded it's full parity with the in-viewer form — root picker, depth,
// live preview, too-large guard — because minting a link should not
// require going back into the tree first.
export function BranchShareCreate({
  treeId,
  showManageLink = true,
}: {
  treeId: string;
  showManageLink?: boolean;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [payload, setPayload] = useState<TreePayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const indexes = useMemo(() => (payload ? buildIndexes(payload) : null), [payload]);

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

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => {
          setOpen(true);
          void load();
        }}
        className="mt-3 rounded-md border border-neutral-300 bg-white px-2.5 py-1 text-[13px] text-neutral-700 transition-colors hover:border-neutral-400 hover:bg-neutral-50"
      >
        {t("shareBranchButton")}
      </button>
    );
  }

  return (
    <div className="mt-3 rounded border border-neutral-200 bg-white p-3">
      {loading ? (
        <p className="text-[13px] text-neutral-500">{t("shareBranchPersonsLoading")}</p>
      ) : failed ? (
        <div className="text-[13px] text-red-700">
          {t("shareBranchPersonsLoadFailed")}{" "}
          <button type="button" onClick={() => void load()} className="underline">
            {t("shareBranchButton")}
          </button>
        </div>
      ) : payload && indexes ? (
        <BranchShareForm
          treeId={treeId}
          persons={payload.persons}
          indexes={indexes}
          initialRootId={null}
          initialGensDown={6}
          showManageLink={showManageLink}
        />
      ) : null}
    </div>
  );
}
