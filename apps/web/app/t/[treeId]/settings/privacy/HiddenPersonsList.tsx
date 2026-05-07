"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { unhidePerson } from "./actions";
import { useT } from "@/lib/i18n/context";

interface HiddenPersonRow {
  id: string;
  name: string;
  firstName: string;
  surname: string;
  birthDate: string | null;
  deathDate: string | null;
  updatedAt: string;
}

export function HiddenPersonsList({
  treeId,
  persons,
}: {
  treeId: string;
  persons: HiddenPersonRow[];
}) {
  const t = useT();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  function doUnhide(personId: string) {
    setError(null);
    setBusyId(personId);
    startTransition(async () => {
      const result = await unhidePerson(treeId, personId);
      setBusyId(null);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      router.refresh();
    });
  }

  if (persons.length === 0) {
    return (
      <div className="rounded border border-neutral-200 bg-white p-4 text-sm text-neutral-500">
        {t("noHiddenPersons")}
      </div>
    );
  }

  return (
    <>
      {error ? (
        <div className="mb-3 rounded border border-red-200 bg-red-50 p-2 text-sm text-red-800">
          {error}
        </div>
      ) : null}
      <section className="rounded border border-neutral-200 bg-white">
        <div className="border-b border-neutral-200 px-4 py-2 text-sm font-semibold">
          {t("hiddenPersonsCount", { count: persons.length })}
        </div>
        <ul className="divide-y divide-neutral-200">
          {persons.map((p) => {
            const dates = [p.birthDate, p.deathDate].filter(Boolean).join(" – ");
            return (
              <li
                key={p.id}
                className="flex items-center justify-between gap-3 px-4 py-3 text-sm"
              >
                <div className="min-w-0 flex-1">
                  <Link
                    href={`/t/${treeId}/tree-v6/${p.id}`}
                    className="font-medium hover:underline"
                  >
                    {p.name || t("unnamed")}
                  </Link>
                  <div className="mt-0.5 text-xs text-neutral-500">
                    {dates || " "}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => doUnhide(p.id)}
                  disabled={pending && busyId === p.id}
                  className="rounded border border-neutral-300 px-3 py-1 text-xs hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {pending && busyId === p.id ? t("working") : t("unhide")}
                </button>
              </li>
            );
          })}
        </ul>
      </section>
    </>
  );
}
