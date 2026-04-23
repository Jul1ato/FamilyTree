"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { requestEditAccess } from "./actions";
import { useT } from "@/lib/i18n/context";

export function RequestAccessButton({
  treeId,
  initialPending,
}: {
  treeId: string;
  initialPending: boolean;
}) {
  const router = useRouter();
  const t = useT();
  const [pending, startTransition] = useTransition();
  const [isRequested, setIsRequested] = useState(initialPending);
  const [message, setMessage] = useState<
    { kind: "success" | "error"; text: string } | null
  >(null);

  if (isRequested) {
    return (
      <span className="rounded border border-neutral-300 bg-neutral-50 px-2 py-0.5 text-xs text-neutral-500">
        {t("accessRequested")}
      </span>
    );
  }

  function onClick() {
    setMessage(null);
    startTransition(async () => {
      const result = await requestEditAccess(treeId);
      if (result.ok) {
        setIsRequested(true);
        setMessage({ kind: "success", text: t("accessRequestSent") });
        router.refresh();
        return;
      }
      if (result.error === "already_pending") {
        setIsRequested(true);
        return;
      }
      if (result.error === "rate_limit") {
        setMessage({ kind: "error", text: t("accessRequestRateLimited") });
        return;
      }
      setMessage({ kind: "error", text: t("accessRequestFailed") });
    });
  }

  return (
    <div className="relative flex items-center">
      <button
        type="button"
        onClick={onClick}
        disabled={pending}
        className="rounded border border-neutral-300 bg-white px-2 py-0.5 text-xs text-neutral-700 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {pending ? t("sending") : t("requestEditAccess")}
      </button>
      {message ? (
        <span
          className={`ml-2 text-xs ${
            message.kind === "success" ? "text-green-700" : "text-red-700"
          }`}
        >
          {message.text}
        </span>
      ) : null}
    </div>
  );
}
