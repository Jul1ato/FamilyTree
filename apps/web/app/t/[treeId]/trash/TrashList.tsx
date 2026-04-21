"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { restorePerson } from "@/app/t/[treeId]/tree/[personId]/actions";
import { useT } from "@/lib/i18n/context";
import { useLocale } from "@/lib/i18n/context";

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
  entries,
}: {
  treeId: string;
  entries: Entry[];
}) {
  const router = useRouter();
  const t = useT();
  const { locale } = useLocale();
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function handleRestore(entry: Entry) {
    setPendingId(entry.id);
    setError(null);
    setMessage(null);
    startTransition(async () => {
      const result = await restorePerson(treeId, entry.id);
      setPendingId(null);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      if (result.skippedRelations > 0) {
        const n = result.skippedRelations;
        const rels = locale === "nl"
          ? `${n} relatie${n === 1 ? "" : "s"}`
          : `${n} relation${n === 1 ? "" : "s"}`;
        setMessage(t("restoredWithSkipped", { name: entry.person_name, n, relations: rels }));
      } else {
        setMessage(t("restoredOk", { name: entry.person_name }));
      }
      router.refresh();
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
        </div>
      ) : null}

      <ul className="divide-y divide-neutral-200 rounded border border-neutral-200 bg-white">
        {entries.map((e) => {
          const rels = Array.isArray(e.relations_snapshot)
            ? e.relations_snapshot.length
            : 0;
          const relWord = rels === 1 ? t("relationSingular") : t("relationPlural");
          return (
            <li key={e.id} className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <div className="truncate text-sm font-medium">
                  {e.person_name || t("unnamed")}
                </div>
                <div className="text-xs text-neutral-500">
                  {t("deleted")} {new Date(e.deleted_at).toLocaleString()} ·{" "}
                  {rels} {relWord} {t("saved")}
                </div>
              </div>
              <button
                type="button"
                onClick={() => handleRestore(e)}
                disabled={pendingId === e.id}
                className="rounded bg-neutral-900 px-3 py-1 text-xs font-medium text-white hover:bg-neutral-800 disabled:cursor-not-allowed disabled:bg-neutral-300"
              >
                {pendingId === e.id ? t("restoring") : t("restore")}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
