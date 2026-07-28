"use client";

import { useEffect, useId, useTransition, useState } from "react";
import { useRouter } from "next/navigation";
import { leaveTree } from "@/app/t/[treeId]/members/actions";
import { useT } from "@/lib/i18n/context";

export function LeaveTreeButton({
  treeId,
  treeName,
  variant = "list",
}: {
  treeId: string;
  treeName?: string;
  variant?: "header" | "list";
}) {
  const t = useT();
  const router = useRouter();
  const titleId = useId();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !pending) {
        setOpen(false);
        setError(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, pending]);

  function close() {
    if (pending) return;
    setOpen(false);
    setError(null);
  }

  function confirmLeave() {
    setError(null);
    startTransition(async () => {
      const result = await leaveTree(treeId);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setOpen(false);
      router.replace("/trees");
      router.refresh();
    });
  }

  const name = treeName ?? t("thisTree");

  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setError(null);
          setOpen(true);
        }}
        className={
          variant === "list"
            ? "rounded border border-neutral-300 px-2 py-1 text-xs text-neutral-600 hover:border-red-300 hover:bg-red-50 hover:text-red-800"
            : "text-xs text-neutral-500 underline-offset-2 hover:text-red-700 hover:underline"
        }
      >
        {t("leaveTree")}
      </button>

      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-900/40 p-4"
          onClick={close}
          role="presentation"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            className="w-full max-w-md rounded bg-white p-4 text-sm shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div id={titleId} className="mb-1 text-base font-semibold text-red-800">
              {t("leaveTree")}
            </div>
            <p className="mb-4 text-sm text-neutral-700">
              {t("leaveTreeConfirm", { name })}
            </p>
            {error ? (
              <div className="mb-3 rounded border border-red-200 bg-red-50 p-2 text-xs text-red-800">
                {error}
              </div>
            ) : null}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={close}
                disabled={pending}
                className="rounded border border-neutral-300 px-3 py-1.5 text-xs hover:bg-neutral-50 disabled:opacity-60"
              >
                {t("cancel")}
              </button>
              <button
                type="button"
                onClick={confirmLeave}
                disabled={pending}
                className="rounded border border-red-300 bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {pending ? t("leavingTree") : t("leaveTreeConfirmYes")}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
