"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useT } from "@/lib/i18n/context";
import type { TranslationFn } from "@/lib/i18n/translations";
import type { TreePayload, TreePerson } from "@/lib/tree/types";
import { PersonPicker } from "@/components/tree/PersonPicker";
import { loadTreePayload, saveTreePayload } from "@/lib/tree/cache";
import { setPersonLink } from "./actions";

/**
 * Self-only control for linking your account to a person node in this
 * tree. Only ever rendered on your own profile, so there is no id
 * argument beyond `treeId` — the server action always writes the
 * caller's own membership row.
 *
 * The picker needs the tree's person list, which this page — unlike the
 * tree viewer — does not already have in memory. Loaded lazily behind
 * the "Link"/"Change" click rather than on mount, mirroring
 * BranchShareCreate's IndexedDB-cache-first fetch but only paying for it
 * once the reader has actually asked to link someone.
 */
export function ThisIsMePicker({
  treeId,
  linked,
}: {
  treeId: string;
  linked: boolean;
}) {
  const t = useT();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [persons, setPersons] = useState<TreePerson[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  async function startLinking() {
    setError(null);
    setOpen(true);
    if (persons) return; // already loaded this visit

    setLoading(true);
    setLoadFailed(false);
    try {
      const cached = await loadTreePayload(treeId);
      if (cached) {
        setPersons(cached.payload.persons);
        setLoading(false);
        // Revalidate in the background; a stale person list is still
        // good enough to pick from. 204 means unchanged, nothing to do.
        fetch(`/api/trees/${treeId}/payload?since=${encodeURIComponent(cached.version)}`, {
          cache: "no-store",
        })
          .then((res) => (res.status === 204 || !res.ok ? null : res.json()))
          .then((body: { payload: TreePayload; version: string } | null) => {
            if (!body) return;
            setPersons(body.payload.persons);
            void saveTreePayload(treeId, body.payload, body.version);
          })
          .catch(() => {});
        return;
      }
      const res = await fetch(`/api/trees/${treeId}/payload?since=`, { cache: "no-store" });
      if (!res.ok) {
        setLoadFailed(true);
        return;
      }
      const body = (await res.json()) as { payload: TreePayload; version: string };
      setPersons(body.payload.persons);
      void saveTreePayload(treeId, body.payload, body.version);
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }

  function pick(personId: string) {
    setError(null);
    startTransition(async () => {
      const result = await setPersonLink(treeId, personId);
      if (result.ok) {
        setOpen(false);
        router.refresh();
      } else {
        setError(linkErrorMessage(result.error, t));
      }
    });
  }

  function remove() {
    setError(null);
    startTransition(async () => {
      const result = await setPersonLink(treeId, null);
      if (result.ok) {
        setOpen(false);
        setPersons(null);
        router.refresh();
      } else {
        setError(linkErrorMessage(result.error, t));
      }
    });
  }

  if (!open) {
    return (
      <div>
        <button
          type="button"
          onClick={() => void startLinking()}
          className="text-xs text-neutral-500 underline underline-offset-2 hover:text-neutral-800"
        >
          {linked ? t("profileLinkPersonChange") : t("profileLinkPersonButton")}
        </button>
        {error ? <p className="mt-1 text-xs text-red-700">{error}</p> : null}
      </div>
    );
  }

  return (
    <div className="mt-1 space-y-1.5">
      {loading ? (
        <p className="text-xs text-neutral-500">{t("shareBranchPersonsLoading")}</p>
      ) : loadFailed ? (
        <p className="text-xs text-red-700">{t("shareBranchPersonsLoadFailed")}</p>
      ) : persons ? (
        <PersonPicker
          persons={persons}
          excludeIds={new Set()}
          onPick={pick}
          disabled={pending}
        />
      ) : null}
      <div className="flex items-center gap-2">
        {linked ? (
          <button
            type="button"
            onClick={remove}
            disabled={pending}
            className="text-xs text-neutral-500 underline underline-offset-2 hover:text-neutral-800 disabled:opacity-50"
          >
            {t("profileLinkPersonRemove")}
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => setOpen(false)}
          disabled={pending}
          className="text-xs text-neutral-400 hover:text-neutral-700"
        >
          {t("cancel")}
        </button>
      </div>
      {error ? <p className="text-xs text-red-700">{error}</p> : null}
    </div>
  );
}

function linkErrorMessage(
  error: "taken" | "invalid" | "unknown",
  t: TranslationFn
): string {
  if (error === "taken") return t("profileLinkPersonTaken");
  if (error === "invalid") return t("profileLinkPersonInvalid");
  return t("profileLinkPersonFailed");
}
