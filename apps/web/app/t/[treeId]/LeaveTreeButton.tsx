"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { leaveTree } from "@/app/t/[treeId]/members/actions";
import { useT } from "@/lib/i18n/context";

export function LeaveTreeButton({
  treeId,
  treeName,
  variant = "header",
}: {
  treeId: string;
  treeName?: string;
  variant?: "header" | "list";
}) {
  const t = useT();
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function onLeave() {
    setError(null);
    startTransition(async () => {
      const result = await leaveTree(treeId);
      if (!result.ok) {
        setError(result.message);
        setConfirming(false);
        return;
      }
      router.replace("/trees");
      router.refresh();
    });
  }

  if (confirming) {
    return (
      <div
        className={
          variant === "list"
            ? "flex flex-col items-end gap-1"
            : "flex flex-wrap items-center gap-2"
        }
        onClick={(e) => e.preventDefault()}
      >
        <span className="text-xs text-neutral-600">
          {t("leaveTreeConfirm", { name: treeName ?? t("thisTree") })}
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={pending}
            onClick={onLeave}
            className="rounded border border-red-300 bg-red-50 px-2 py-1 text-xs font-medium text-red-800 hover:bg-red-100 disabled:opacity-60"
          >
            {pending ? t("leavingTree") : t("leaveTreeConfirmYes")}
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => setConfirming(false)}
            className="rounded border border-neutral-300 px-2 py-1 text-xs text-neutral-600 hover:bg-neutral-50"
          >
            {t("cancel")}
          </button>
        </div>
        {error ? <span className="text-xs text-red-700">{error}</span> : null}
      </div>
    );
  }

  return (
    <div className="flex flex-col items-end gap-1" onClick={(e) => e.preventDefault()}>
      <button
        type="button"
        onClick={() => setConfirming(true)}
        className={
          variant === "list"
            ? "rounded border border-neutral-300 px-2 py-1 text-xs text-neutral-600 hover:border-red-300 hover:bg-red-50 hover:text-red-800"
            : "text-xs text-neutral-500 underline-offset-2 hover:text-red-700 hover:underline"
        }
      >
        {t("leaveTree")}
      </button>
      {error ? <span className="text-xs text-red-700">{error}</span> : null}
    </div>
  );
}
