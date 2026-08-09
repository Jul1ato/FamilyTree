"use client";

import { useMemo, useState } from "react";
import { useT } from "@/lib/i18n/context";
import { yearOf } from "@/lib/date";
import type { TreePerson } from "@/lib/tree/types";
import type { TreeIndexes } from "@/lib/tree/indexes";
import { computeRelatedSet } from "@/lib/tree/pedigree-v3";
import { PRINT_MAX_CARDS } from "@/lib/tree/print-model";
import { PersonPicker } from "@/components/tree/PersonPicker";
import { PremiumSelect } from "@/components/ui/PremiumSelect";
import { MfaReverifyLink } from "@/components/MfaReverifyLink";
import { createBranchShare } from "@/app/t/[treeId]/members/actions";

const DEPTH_OPTIONS = ["1", "2", "3", "4", "5", "6"];

// "Share this branch" — mints a read-only link to a chosen branch and
// shows it, ready to be pasted into an email. Used both inline in the
// tree viewer (root pre-filled with whoever is on screen) and on the
// members page (root chosen from scratch), which is why the root is a
// prop rather than always "the person the viewer is looking at".
export function BranchShareForm({
  treeId,
  persons,
  indexes,
  initialRootId = null,
  initialGensDown = 6,
  onPreviewBranch,
  showManageLink = true,
}: {
  treeId: string;
  persons: TreePerson[];
  indexes: TreeIndexes;
  initialRootId?: string | null;
  initialGensDown?: number;
  onPreviewBranch?: (rootId: string, depth: number) => void;
  // False when the form already lives on the page it would otherwise
  // link to (the members page's own "shared branches" card) — a link
  // to the page you're standing on is not a link.
  showManageLink?: boolean;
}) {
  const t = useT();
  const [rootId, setRootId] = useState<string | null>(initialRootId);
  const [depth, setDepth] = useState(initialGensDown);
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reverifyTo, setReverifyTo] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const hiddenIds = useMemo(
    () => new Set(persons.filter((p) => p.hidden).map((p) => p.id)),
    [persons]
  );

  const root = rootId ? indexes.personById.get(rootId) : undefined;

  const preview = useMemo(() => {
    if (!rootId || !indexes.personById.has(rootId)) return null;
    const set = computeRelatedSet(indexes, rootId, "branch", { gensDown: depth });
    let personCount = 0;
    for (const id of set) {
      if (!indexes.personById.get(id)?.hidden) personCount++;
    }
    // Bounded BFS over children only — the same descendants-only shape
    // the link itself will contain — to report how many generations
    // that depth actually reaches. A childless root reads "1
    // generation", which is honest: the root is on the page.
    let maxLevel = 0;
    let frontier = [rootId];
    const seen = new Set([rootId]);
    for (let level = 1; level <= depth && frontier.length > 0; level++) {
      const next: string[] = [];
      for (const id of frontier) {
        for (const childId of indexes.childrenOf.get(id) ?? []) {
          if (!seen.has(childId)) {
            seen.add(childId);
            next.push(childId);
          }
        }
      }
      if (next.length > 0) maxLevel = level;
      frontier = next;
    }
    return { personCount, generations: maxLevel + 1 };
  }, [indexes, rootId, depth]);

  // Over the print cap: the shared page itself works at any size (the
  // far-zoom canvas handles thousands of cards) — only its print
  // sub-route can't produce a readable document past this many people.
  // Create stays enabled; the note below just sets that expectation.
  const overPrintLimit = !!preview && preview.personCount > PRINT_MAX_CARDS;

  async function create() {
    if (!rootId) return;
    setBusy(true);
    setError(null);
    setReverifyTo(null);
    try {
      const res = await createBranchShare(treeId, rootId, depth);
      if (res.ok) {
        setUrl(res.share.url);
      } else {
        setError(res.message);
        setReverifyTo(res.error === "mfa_verify" ? (res.redirectTo ?? null) : null);
      }
    } catch {
      setError(t("shareBranchFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="text-[13px]">
      <p className="text-neutral-600">{t("shareBranchIntro")}</p>

      <div className="mt-3">
        <div className="mb-1 text-xs text-neutral-600">{t("shareBranchRootLabel")}</div>
        {root ? (
          <div className="flex items-center justify-between gap-2 rounded border border-neutral-200 bg-neutral-50 px-2 py-1.5">
            <span className="truncate text-sm text-neutral-900">
              {root.name || t("unnamed")}
              {yearOf(root.birth) ? (
                <span className="ml-2 text-xs text-neutral-500">{yearOf(root.birth)}</span>
              ) : null}
            </span>
            <button
              type="button"
              onClick={() => {
                setRootId(null);
                setUrl(null);
              }}
              className="shrink-0 text-xs text-neutral-500 underline hover:text-neutral-900"
            >
              {t("shareBranchChangeRoot")}
            </button>
          </div>
        ) : (
          <PersonPicker
            persons={persons}
            excludeIds={hiddenIds}
            onPick={(id) => {
              setRootId(id);
              setUrl(null);
            }}
          />
        )}
      </div>

      <div className="mt-3">
        <div className="mb-1 text-xs text-neutral-600">{t("shareBranchDepthLabel")}</div>
        <PremiumSelect<string>
          value={String(depth)}
          onChange={(next) => {
            setDepth(Number(next));
            setUrl(null);
          }}
          ariaLabel={t("shareBranchDepthLabel")}
          className="w-full px-3 py-1.5 text-sm"
          options={DEPTH_OPTIONS.map((n) => ({
            value: n,
            label: t("shareBranchRowDepth", { count: n }),
          }))}
        />
      </div>

      {preview ? (
        <p className="mt-2 text-xs text-neutral-500">
          {t("printSummary", { persons: preview.personCount, generations: preview.generations })}
        </p>
      ) : null}

      {overPrintLimit ? (
        <p className="mt-2 text-xs text-neutral-500">
          {t("shareBranchPrintLimitNote", { max: PRINT_MAX_CARDS })}
        </p>
      ) : null}

      {onPreviewBranch && rootId ? (
        <button
          type="button"
          onClick={() => onPreviewBranch(rootId, depth)}
          className="mt-2 text-xs text-neutral-500 underline hover:text-neutral-900"
        >
          {t("shareBranchPreviewInTree")}
        </button>
      ) : null}

      {url ? (
        <>
          <div className="mt-3 flex items-center gap-1.5">
            <input
              readOnly
              value={url}
              onFocus={(e) => e.currentTarget.select()}
              className="min-w-0 flex-1 rounded border border-neutral-300 bg-neutral-50 px-2 py-1 font-mono text-[11px] text-neutral-700"
            />
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(url);
                  setCopied(true);
                } catch {
                  // Clipboard blocked (insecure context, or the user
                  // said no). The link is on screen and selectable,
                  // so there is nothing to recover from.
                }
              }}
              className="shrink-0 rounded-md bg-neutral-900 px-2.5 py-1 text-[12px] font-medium text-white hover:bg-neutral-700"
            >
              {copied ? t("shareBranchCopied") : t("shareBranchCopy")}
            </button>
          </div>
          <a
            href={url}
            target="_blank"
            rel="noopener"
            className="mt-1.5 inline-block text-[12px] text-neutral-500 underline hover:text-neutral-900"
          >
            {t("shareBranchOpen")}
          </a>
        </>
      ) : (
        <button
          type="button"
          onClick={create}
          disabled={busy || !rootId}
          className="mt-3 rounded-md bg-neutral-900 px-3 py-1.5 text-[12px] font-medium text-white hover:bg-neutral-700 disabled:opacity-50"
        >
          {busy ? t("shareBranchCreating") : t("shareBranchCreate")}
        </button>
      )}

      {error ? (
        <p className="mt-2 text-[12px] text-red-700">
          {error}
          {reverifyTo ? (
            <>
              {" "}
              <MfaReverifyLink href={reverifyTo} />
            </>
          ) : null}
        </p>
      ) : null}

      <p className="mt-2.5 border-t border-neutral-100 pt-2 text-[11px] leading-relaxed text-neutral-500">
        {t("shareBranchWarning")}
        {showManageLink ? (
          <>
            {" "}
            <a href={`/t/${treeId}/members`} className="underline hover:text-neutral-800">
              {t("shareBranchListTitle")}
            </a>
          </>
        ) : null}
      </p>
    </div>
  );
}
