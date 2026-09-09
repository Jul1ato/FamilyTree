"use client";
import { PersonCollaboration } from "@/components/collaboration/PersonCollaboration";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  restorePerson,
  deleteAuditPermanently,
} from "@/app/t/[treeId]/tree/[personId]/actions";
import { useT, useLocale } from "@/lib/i18n/context";
import { MfaReverifyLink } from "@/components/MfaReverifyLink";
import { Dialog } from "@/components/ui/Dialog";

interface Entry {
  id: string;
  original_person_id: string;
  person_name: string;
  deleted_at: string;
  restored_at: string | null;
  relations_snapshot: unknown;
}

export function TrashList({
  treeId,
  entries: entriesProp,
  canPurge = false,
}: {
  treeId: string;
  entries: Entry[];
  /** Owner-only: permanent delete of trash entries. */
  canPurge?: boolean;
}) {
  const router = useRouter();
  const t = useT();
  const { locale } = useLocale();
  const [entries, setEntries] = useState(entriesProp);
  const [prevEntriesProp, setPrevEntriesProp] = useState(entriesProp);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkPending, setBulkPending] = useState<"restore" | "delete" | null>(
    null,
  );
  const [, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A permanent delete needs a FRESH second-factor verification. When
  // that is what failed, the server says where to re-verify — without the
  // link the bulk error just reads "N failed" with no way to fix it.
  const [reverifyTo, setReverifyTo] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  if (entriesProp !== prevEntriesProp) {
    setPrevEntriesProp(entriesProp);
    setEntries(entriesProp);
  }

  // Selection IDs may include rows that have since been restored or
  // deleted from another tab — count and the master-checkbox state are
  // derived from the intersection so stale ids never affect the UI.
  // Action handlers also filter `entries` by `selected`, so stale ids
  // can never become action targets.
  const selectedCount = useMemo(
    () => entries.reduce((n, e) => (selected.has(e.id) ? n + 1 : n), 0),
    [entries, selected],
  );
  const allSelected = entries.length > 0 && selectedCount === entries.length;
  const someSelected = selectedCount > 0 && !allSelected;

  function clearBanners() {
    setError(null);
    setReverifyTo(null);
    setMessage(null);
  }

  function toggleOne(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSelected((prev) =>
      prev.size === entries.length
        ? new Set()
        : new Set(entries.map((e) => e.id)),
    );
  }

  // Bulk restore is a sequential loop because each restorePerson runs
  // its own conflict logic (id collisions, missing endpoints). Trash is
  // capped at 500/tree by retention rules so latency stays bounded.
  function handleRestoreSelected() {
    if (selectedCount === 0 || bulkPending) return;
    setBulkPending("restore");
    clearBanners();
    const targets = entries.filter((e) => selected.has(e.id));
    const targetIds = new Set(targets.map((e) => e.id));
    const prevEntries = entries;
    setEntries((list) => list.filter((e) => !targetIds.has(e.id)));
    setSelected(new Set());
    startTransition(async () => {
      let restored = 0;
      let failed = 0;
      let skippedRelations = 0;
      const failedIds = new Set<string>();
      for (const entry of targets) {
        const result = await restorePerson(treeId, entry.id);
        if (result.ok) {
          restored += 1;
          skippedRelations += result.skippedRelations;
        } else {
          failed += 1;
          failedIds.add(entry.id);
        }
      }
      setBulkPending(null);
      if (failedIds.size > 0) {
        setEntries((list) => [
          ...prevEntries.filter((e) => failedIds.has(e.id)),
          ...list,
        ]);
      }
      if (failed > 0) {
        setError(t("restoredAllPartial", { restored, failed }));
      } else if (skippedRelations > 0) {
        const rels =
          locale === "nl"
            ? `${skippedRelations} relatie${skippedRelations === 1 ? "" : "s"}`
            : `${skippedRelations} relation${skippedRelations === 1 ? "" : "s"}`;
        setMessage(
          t("restoredAllWithSkipped", {
            restored,
            skipped: skippedRelations,
            relations: rels,
          }),
        );
      } else {
        setMessage(t("restoredCountOk", { count: restored }));
      }
      // Background sync for trash count badge in the layout header.
      startTransition(() => {
        router.refresh();
      });
    });
  }

  function handleDeleteSelected() {
    if (!canPurge || selectedCount === 0 || bulkPending) return;
    setBulkPending("delete");
    clearBanners();
    const targets = entries.filter((e) => selected.has(e.id));
    const targetIds = new Set(targets.map((e) => e.id));
    const prevEntries = entries;
    setEntries((list) => list.filter((e) => !targetIds.has(e.id)));
    setSelected(new Set());
    setConfirmingDelete(false);
    startTransition(async () => {
      let deleted = 0;
      let failed = 0;
      const failedIds = new Set<string>();
      let mfaRedirect: string | null = null;
      for (const entry of targets) {
        const result = await deleteAuditPermanently(treeId, entry.id);
        if (result.ok) deleted += 1;
        else {
          failed += 1;
          failedIds.add(entry.id);
          if (result.error === "mfa_verify" && result.redirectTo) {
            mfaRedirect = result.redirectTo;
          }
        }
      }
      setBulkPending(null);
      if (failedIds.size > 0) {
        setEntries((list) => [
          ...prevEntries.filter((e) => failedIds.has(e.id)),
          ...list,
        ]);
      }
      if (failed > 0) {
        setError(t("deletedSelectedPartial", { deleted, failed }));
        // Every one of them failed the same gate — offer the way out.
        setReverifyTo(mfaRedirect);
      } else {
        setMessage(t("deletedSelectedOk", { count: deleted }));
      }
      startTransition(() => {
        router.refresh();
      });
    });
  }

  if (entries.length === 0) {
    return (
      <div className="rounded border border-neutral-200 bg-white p-6 text-sm text-neutral-600">
        {t("nothingInTrash")}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {message ? (
        <div className="rounded border border-green-200 bg-green-50 p-3 text-sm text-green-800">
          {message}
        </div>
      ) : null}
      {error ? (
        <div className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {error}
          {reverifyTo ? (
            <>
              {" "}
              <MfaReverifyLink href={reverifyTo} />
            </>
          ) : null}
        </div>
      ) : null}

      <div className="overflow-hidden rounded-md border border-neutral-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        <Toolbar
          totalCount={entries.length}
          selectedCount={selectedCount}
          allSelected={allSelected}
          someSelected={someSelected}
          onToggleAll={toggleAll}
          onRestore={handleRestoreSelected}
          onDelete={canPurge ? () => setConfirmingDelete(true) : undefined}
          bulkPending={bulkPending}
          canPurge={canPurge}
        />
        <ul className="divide-y divide-neutral-100">
          {entries.map((e) => {
            const rels = Array.isArray(e.relations_snapshot)
              ? e.relations_snapshot.length
              : 0;
            const relWord =
              rels === 1 ? t("relationSingular") : t("relationPlural");
            const isChecked = selected.has(e.id);
            return (
              <li
                key={e.id}
                onClick={() => !bulkPending && toggleOne(e.id)}
                className={[
                  "group flex cursor-pointer items-center gap-3 px-4 py-2.5 transition-colors",
                  isChecked ? "bg-neutral-50/80" : "hover:bg-neutral-50/60",
                  bulkPending ? "pointer-events-none opacity-60" : "",
                ].join(" ")}
              >
                <Tickbox
                  checked={isChecked}
                  ariaLabel={t("selectRow", {
                    name: e.person_name || t("unnamed"),
                  })}
                  onChange={() => toggleOne(e.id)}
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium text-neutral-800">
                    {e.person_name || t("unnamed")}
                  </div>
                  <PersonCollaboration
                    treeId={treeId}
                    personId={e.original_person_id}
                    compact
                  />
                  <div className="text-xs text-neutral-500">
                    {t("deleted")} {new Date(e.deleted_at).toLocaleString()} ·{" "}
                    {rels} {relWord} {t("saved")}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      </div>

      {confirmingDelete && canPurge ? (
        <DeleteSelectedDialog
          count={selectedCount}
          pending={bulkPending === "delete"}
          onCancel={() => setConfirmingDelete(false)}
          onConfirm={handleDeleteSelected}
        />
      ) : null}
    </div>
  );
}

function Toolbar({
  totalCount,
  selectedCount,
  allSelected,
  someSelected,
  onToggleAll,
  onRestore,
  onDelete,
  bulkPending,
  canPurge,
}: {
  totalCount: number;
  selectedCount: number;
  allSelected: boolean;
  someSelected: boolean;
  onToggleAll: () => void;
  onRestore: () => void;
  onDelete?: () => void;
  bulkPending: "restore" | "delete" | null;
  canPurge: boolean;
}) {
  const t = useT();
  const hasSelection = selectedCount > 0;
  return (
    <div className="flex items-center gap-3 border-b border-neutral-200 bg-neutral-50/60 px-4 py-2 text-xs">
      <Tickbox
        checked={allSelected}
        indeterminate={someSelected}
        ariaLabel={t("selectAll")}
        onChange={onToggleAll}
      />
      {hasSelection ? (
        <>
          <span className="text-neutral-700">
            {t("selectedCount", { count: selectedCount })}
          </span>
          <div className="ml-auto flex items-center gap-1.5">
            <button
              type="button"
              onClick={onRestore}
              disabled={bulkPending !== null}
              className="rounded-md border border-neutral-200 bg-white px-2.5 py-1 text-xs text-neutral-700 transition-colors hover:border-neutral-400 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {bulkPending === "restore"
                ? t("restoring")
                : t("restoreSelected", { count: selectedCount })}
            </button>
            {canPurge && onDelete ? (
              <button
                type="button"
                onClick={onDelete}
                disabled={bulkPending !== null}
                className="rounded-md border border-red-200 bg-white px-2.5 py-1 text-xs text-red-700 transition-colors hover:border-red-300 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {t("deleteSelected", { count: selectedCount })}
              </button>
            ) : null}
          </div>
        </>
      ) : (
        <span className="text-neutral-500">
          {t("trashCount", { count: totalCount })}
        </span>
      )}
    </div>
  );
}

function Tickbox({
  checked,
  indeterminate,
  ariaLabel,
  onChange,
}: {
  checked: boolean;
  indeterminate?: boolean;
  ariaLabel: string;
  onChange: () => void;
}) {
  // Custom checkbox so we can match the V6 palette and render an
  // indeterminate state without the half-styled native control. Click
  // is captured here and `stopPropagation` keeps the row's onClick
  // (which also toggles) from firing twice.
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={indeterminate ? "mixed" : checked}
      aria-label={ariaLabel}
      onClick={(e) => {
        e.stopPropagation();
        onChange();
      }}
      className={[
        "inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors",
        checked || indeterminate
          ? "border-neutral-900 bg-neutral-900 text-white"
          : "border-neutral-300 bg-white text-transparent hover:border-neutral-500",
      ].join(" ")}
    >
      {indeterminate ? (
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
          <path
            d="M2 5 L8 5"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        </svg>
      ) : (
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
          <path
            d="M2 5.2 L4.2 7.4 L8 3"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )}
    </button>
  );
}

function DeleteSelectedDialog({
  count,
  pending,
  onCancel,
  onConfirm,
}: {
  count: number;
  pending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const t = useT();
  const inputRef = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState("");

  // Locale-aware confirmation phrase. The count is embedded so a stray
  // click on a different row count produces a different required phrase
  // — the user can't muscle-memory through it.
  const requiredPhrase = useMemo(
    () => t("deleteSelectedPhrase", { count }),
    [t, count],
  );
  const phraseMatches =
    typed.trim().toLowerCase() === requiredPhrase.toLowerCase();

  // Focus the input after the Dialog shell focuses its panel (the
  // timeout wins the race). Escape/backdrop dismissal is the Dialog's
  // job; its onClose carries the same !pending guard.
  useEffect(() => {
    const id = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(id);
  }, []);

  return (
    <Dialog
      open
      onClose={() => {
        if (!pending) onCancel();
      }}
      labelledBy="trash-delete-title"
      panelClassName="ring-1 ring-black/5"
    >
      <div className="p-4 text-sm">
        <div
          id="trash-delete-title"
          className="mb-2 flex items-center gap-2 text-base font-semibold text-red-700"
        >
          <span aria-hidden>⚠</span>
          {t("deleteSelectedTitle", { count })}
        </div>
        <div className="mb-3 text-neutral-700">
          {t("deleteSelectedWarning")}
        </div>
        <label className="block text-xs font-medium text-neutral-700">
          {t("typePhraseToConfirm", { phrase: requiredPhrase })}
          <input
            ref={inputRef}
            type="text"
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && phraseMatches && !pending) {
                e.preventDefault();
                onConfirm();
              }
            }}
            disabled={pending}
            className={[
              "mt-1 w-full rounded border px-2 py-1.5 text-sm font-normal outline-none",
              phraseMatches
                ? "border-red-400 bg-red-50 focus:border-red-500"
                : "border-neutral-300 bg-white focus:border-neutral-600",
            ].join(" ")}
            placeholder={requiredPhrase}
          />
        </label>
        <div className="mt-4 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={pending}
            className="rounded-md border border-neutral-200 bg-white px-3 py-1.5 text-xs text-neutral-700 hover:border-neutral-400 hover:bg-neutral-50 disabled:cursor-not-allowed"
          >
            {t("cancel")}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={!phraseMatches || pending}
            className="rounded-md bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:bg-red-300"
          >
            {pending ? t("deleting") : t("yesDeleteSelected")}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
