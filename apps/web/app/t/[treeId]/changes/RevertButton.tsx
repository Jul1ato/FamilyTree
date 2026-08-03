"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useT } from "@/lib/i18n/context";

type Phase = "idle" | "confirm" | "sending" | "done";

/**
 * The route answers with a machine-readable `error`; the status alone
 * lumps four unrelated situations together under 409, and telling
 * someone to "undo the newer change first" when the person has been
 * deleted is advice they can't act on.
 */
function messageFor(
  status: number,
  error: string | undefined,
  t: ReturnType<typeof useT>
): string {
  switch (error) {
    case "no_effect":
      return t("changesRevertNoEffect");
    case "already_reverted":
      return t("changesRevertAlready");
    case "person_gone":
      return t("changesRevertPersonGone");
    case "conflict":
      return t("changesRevertConflict");
    case "rate_limited":
      return t("changesRevertTooFast");
    case "forbidden":
      return t("changesRevertForbidden");
  }
  if (status === 429) return t("changesRevertTooFast");
  if (status === 403) return t("changesRevertForbidden");
  if (status === 409) return t("changesRevertConflict");
  return t("changesRevertFailed");
}

/**
 * Undo one person edit.
 *
 * Two-step inline confirm rather than window.confirm: the dialog is
 * modal, unstyled, and — on a feed where every row looks alike — gives
 * no indication of WHICH row is about to be undone. Expanding in place
 * keeps the change being reverted on screen next to the question.
 *
 * Success lands in the feed as a new row — but router.refresh() re-runs
 * the Server Components without remounting this one, so the state has to
 * settle itself. It settles on "done" rather than back on "Undo": the
 * row it belongs to is still on screen, and offering the same undo again
 * would only earn a 409.
 */
export function RevertButton({
  treeId,
  changeId,
  partial,
}: {
  treeId: string;
  changeId: string;
  /** The same save also touched notes/photo, which can't be restored. */
  partial: boolean;
}) {
  const t = useT();
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  async function revert() {
    setPhase("sending");
    setError(null);
    try {
      const res = await fetch("/api/changes/revert", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ treeId, changeId }),
      });
      const body = (await res.json().catch(() => null)) as
        | { ok?: boolean; error?: string }
        | null;

      // `res.ok` alone is not proof: fetch follows redirects, so an
      // expired session that gets bounced to /login arrives here as a
      // 200 full of HTML. Only the route's own `{ok:true}` counts.
      if (res.ok && body?.ok === true) {
        setPhase("done");
        startTransition(() => router.refresh());
        return;
      }
      // The status alone isn't enough either: 409 covers a field somebody
      // moved afterwards, a person who has since been deleted, a change
      // already undone, and one the app's own rules would swallow. Each
      // needs different advice, so the route's `error` decides.
      setError(messageFor(res.status, body?.error, t));
      setPhase("confirm");
    } catch {
      setError(t("changesRevertFailed"));
      setPhase("confirm");
    }
  }

  if (phase === "done") {
    return (
      <p role="status" className="mt-1.5 text-xs text-neutral-500">
        {t("changesRevertDone")}
      </p>
    );
  }

  if (phase === "idle") {
    return (
      <div className="mt-1.5">
        <button
          type="button"
          onClick={() => setPhase("confirm")}
          className="text-xs text-neutral-500 underline underline-offset-2 hover:text-neutral-800"
        >
          {t("changesRevert")}
        </button>
      </div>
    );
  }

  return (
    <div className="mt-1.5 text-xs text-neutral-600">
      <div className="flex flex-wrap items-center gap-2">
        <span>{t("changesRevertConfirm")}</span>
        <button
          type="button"
          onClick={revert}
          disabled={phase === "sending"}
          className="rounded border border-neutral-300 bg-white px-2 py-0.5 font-medium text-neutral-800 transition-colors hover:border-neutral-500 disabled:opacity-50"
        >
          {phase === "sending" ? t("changesRevertPending") : t("changesRevert")}
        </button>
        <button
          type="button"
          onClick={() => {
            setPhase("idle");
            setError(null);
          }}
          disabled={phase === "sending"}
          className="text-neutral-500 underline underline-offset-2 hover:text-neutral-800 disabled:opacity-50"
        >
          {t("changesRevertCancel")}
        </button>
      </div>
      {partial ? (
        <p className="mt-1 italic text-neutral-500">
          {t("changesRevertPartialNote")}
        </p>
      ) : null}
      {error ? (
        <p role="status" className="mt-1 text-red-700">
          {error}
        </p>
      ) : null}
    </div>
  );
}
