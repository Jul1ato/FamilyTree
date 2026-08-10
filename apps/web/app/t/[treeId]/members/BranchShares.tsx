"use client";

import { useState, useTransition } from "react";
import { useT } from "@/lib/i18n/context";
import type { TranslationKey } from "@/lib/i18n/translations";
import type { FilterMode } from "@/lib/tree/pedigree-v3";
import { revokeBranchShare } from "./actions";

export interface BranchShareDisplay {
  id: string;
  url: string;
  rootName: string;
  mode: FilterMode;
  gensUp: number;
  gensDown: number;
  showNotes: boolean;
  showPhotos: boolean;
  hideLiving: boolean;
  yearOnlyDates: boolean;
  hasPassword: boolean;
  createdLabel: string;
  expiresLabel: string | null;
  expired: boolean;
}

const SCOPE_LABEL_KEYS: Record<FilterMode, TranslationKey> = {
  production: "toolbarViewClose",
  extended: "toolbarViewExtended",
  "strict-lineage": "toolbarViewDirect",
  branch: "toolbarViewBranch",
  everyone: "toolbarViewEveryone",
};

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
        {visible.length === 0 ? (
          <p className="text-sm text-neutral-500">{t("shareBranchListEmpty")}</p>
        ) : (
          <ul className="divide-y divide-neutral-100">
            {visible.map((s) => (
              <li
                key={s.id}
                className="flex flex-wrap items-center gap-2 py-3 first:pt-0 last:pb-0"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate text-sm font-medium text-neutral-900">
                      {s.rootName}
                    </span>
                    <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-[10px] text-neutral-600">
                      {t("shareRowScope", { scope: t(SCOPE_LABEL_KEYS[s.mode]) })}
                    </span>
                    {s.showNotes ? (
                      <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] text-amber-800">
                        {t("shareRowNotesOn")}
                      </span>
                    ) : null}
                    {!s.showPhotos ? (
                      <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-[10px] text-neutral-600">
                        {t("shareRowPhotosOff")}
                      </span>
                    ) : null}
                    {s.hideLiving ? (
                      <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-[10px] text-neutral-600">
                        {t("shareRowHideLiving")}
                      </span>
                    ) : null}
                    {s.yearOnlyDates ? (
                      <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-[10px] text-neutral-600">
                        {t("shareRowYearOnly")}
                      </span>
                    ) : null}
                    {s.hasPassword ? (
                      <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-[10px] text-neutral-600">
                        {t("shareRowPassword")}
                      </span>
                    ) : null}
                    {s.expiresLabel ? (
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] ${
                          s.expired
                            ? "bg-red-100 text-red-800"
                            : "bg-amber-100 text-amber-950"
                        }`}
                      >
                        {s.expired
                          ? t("shareRowExpired")
                          : t("shareRowExpires", { date: s.expiresLabel })}
                      </span>
                    ) : null}
                  </div>
                  <div className="mt-0.5 truncate font-mono text-[11px] text-neutral-500">
                    {s.url}
                  </div>
                  <div className="mt-0.5 text-[11px] text-neutral-400">
                    {t("shareBranchCreatedColumn")}: {s.createdLabel}
                    {s.mode === "production" || s.mode === "branch" ? (
                      <> · {t("shareBranchRowDepth", { count: s.gensDown })}</>
                    ) : null}
                    {s.mode === "production" ? (
                      <> · {t("shareBranchRowGensUp", { count: s.gensUp })}</>
                    ) : null}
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
