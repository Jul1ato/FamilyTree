"use client";

import { useState, useTransition } from "react";
import { useT } from "@/lib/i18n/context";
import { revokeBranchShare } from "./actions";
import { BranchShareCreate } from "./BranchShareCreate";

export interface BranchShareDisplay {
  id: string;
  url: string;
  rootName: string;
  gensDown: number;
  createdLabel: string;
}

// The other half of "Share this branch": the place where a link can be
// taken back. Minting one happens either here or in the tree viewer, in
// the flow where someone is looking at the branch they mean to send —
// but a year later the question is "who can see us", and that question
// is asked here, in the same card that made the link, which is the only
// other answer to it.
export function BranchShares({
  treeId,
  shares,
}: {
  treeId: string;
  shares: BranchShareDisplay[];
}) {
  const t = useT();
  const [pending, startTransition] = useTransition();
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Revoked rows disappear immediately rather than waiting for the
  // revalidation to come back — "withdraw" is the one action here whose
  // result someone may be watching the clock on.
  const [gone, setGone] = useState<Set<string>>(new Set());

  const visible = shares.filter((s) => !gone.has(s.id));

  return (
    <section className="rounded border border-neutral-200 bg-white">
      <div className="border-b border-neutral-200 px-4 py-3">
        <div className="text-sm font-semibold">{t("shareBranchListTitle")}</div>
        <p className="mt-0.5 text-xs text-neutral-500">{t("shareBranchListIntro")}</p>
      </div>

      <div className="px-4 py-3">
        <BranchShareCreate treeId={treeId} showManageLink={false} />

        {visible.length === 0 ? (
          <p className="mt-3 text-sm text-neutral-500">{t("shareBranchListEmpty")}</p>
        ) : (
          <ul className="mt-3 divide-y divide-neutral-100">
            {visible.map((s) => (
              <li
                key={s.id}
                className="flex flex-wrap items-center gap-2 py-3 first:pt-0 last:pb-0"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium text-neutral-900">
                    {s.rootName}
                  </div>
                  <div className="mt-0.5 truncate font-mono text-[11px] text-neutral-500">
                    {s.url}
                  </div>
                  <div className="mt-0.5 text-[11px] text-neutral-400">
                    {t("shareBranchCreatedColumn")}: {s.createdLabel} ·{" "}
                    {t("shareBranchRowDepth", { count: s.gensDown })}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(s.url);
                      setCopiedId(s.id);
                    } catch {
                      // Clipboard unavailable — the URL is on screen.
                    }
                  }}
                  className="rounded-md border border-neutral-300 bg-white px-2.5 py-1 text-[12px] text-neutral-700 hover:bg-neutral-50"
                >
                  {copiedId === s.id ? t("shareBranchCopied") : t("shareBranchCopy")}
                </button>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => {
                    if (!window.confirm(t("shareBranchRevokeConfirm"))) return;
                    setError(null);
                    startTransition(async () => {
                      const res = await revokeBranchShare(treeId, s.id);
                      if (res.ok) {
                        setGone((g) => new Set(g).add(s.id));
                      } else {
                        setError(res.message);
                      }
                    });
                  }}
                  className="rounded-md border border-red-200 bg-white px-2.5 py-1 text-[12px] text-red-700 hover:bg-red-50 disabled:opacity-50"
                >
                  {t("shareBranchRevoke")}
                </button>
              </li>
            ))}
          </ul>
        )}

        {error ? (
          <p className="mt-2 text-[13px] text-red-700">{error}</p>
        ) : null}
      </div>
    </section>
  );
}
