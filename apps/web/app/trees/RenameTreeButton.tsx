"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useT } from "@/lib/i18n/context";
import { renameTree } from "./actions";

function CogIcon({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      <path d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9c.3.6.9 1 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" />
    </svg>
  );
}

export function RenameTreeButton({
  treeId,
  treeName,
}: {
  treeId: string;
  treeName: string;
}) {
  const t = useT();
  const router = useRouter();
  const titleId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(treeName);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName(treeName); // eslint-disable-line react-hooks/set-state-in-effect
    setError(null);
    const id = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 0);
    return () => window.clearTimeout(id);
  }, [open, treeName]);

  function close() {
    if (pending) return;
    setOpen(false);
    setError(null);
  }

  function save() {
    const trimmed = name.trim();
    if (!trimmed) {
      setError(t("renameTreeEmpty"));
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = await renameTree(treeId, trimmed);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setOpen(false);
      router.refresh();
    });
  }

  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen(true);
        }}
        aria-label={t("renameTree")}
        title={t("renameTree")}
        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded border border-transparent text-neutral-400 hover:border-neutral-300 hover:bg-neutral-50 hover:text-neutral-800"
      >
        <CogIcon className="h-4 w-4" />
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
            <div id={titleId} className="mb-1 text-base font-semibold">
              {t("renameTreeTitle")}
            </div>
            <p className="mb-3 text-xs text-neutral-500">{t("renameTreeHelp")}</p>
            <label className="flex flex-col gap-1 text-sm">
              {t("treeNameLabel")}
              <input
                ref={inputRef}
                type="text"
                value={name}
                maxLength={120}
                disabled={pending}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    save();
                  }
                  if (e.key === "Escape") {
                    e.preventDefault();
                    close();
                  }
                }}
                className="rounded border border-neutral-300 bg-white px-3 py-2 outline-none focus:border-neutral-600"
              />
            </label>
            {error ? (
              <div className="mt-2 rounded border border-red-200 bg-red-50 p-2 text-xs text-red-800">
                {error}
              </div>
            ) : null}
            <div className="mt-4 flex justify-end gap-2">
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
                onClick={save}
                disabled={pending || !name.trim()}
                className="rounded bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-neutral-800 disabled:cursor-not-allowed disabled:bg-neutral-300"
              >
                {pending ? t("saving") : t("save")}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
