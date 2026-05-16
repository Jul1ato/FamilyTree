"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useT } from "@/lib/i18n/context";
import { applyResetPassword } from "./actions";

export function ResetPasswordForm({ next }: { next: string }) {
  const t = useT();
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const canSubmit =
    password.length >= 8 && confirm === password && !pending;

  function submit() {
    if (!canSubmit) return;
    setError(null);
    startTransition(async () => {
      const result = await applyResetPassword(password);
      if (result.ok) {
        router.replace(next);
        router.refresh();
      } else {
        setError(result.message);
      }
    });
  }

  const inputCls =
    "w-full rounded border border-neutral-300 bg-white px-3 py-2 outline-none focus:border-neutral-600";

  return (
    <div className="flex flex-col gap-3">
      <label className="flex flex-col gap-1 text-sm">
        {t("newPassword")}
        <input
          type="password"
          autoComplete="new-password"
          minLength={8}
          autoFocus
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className={inputCls}
        />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        {t("confirmNewPassword")}
        <input
          type="password"
          autoComplete="new-password"
          minLength={8}
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") submit();
          }}
          className={inputCls}
        />
        {confirm.length > 0 && confirm !== password ? (
          <span className="text-xs text-red-700">
            {t("passwordsDontMatch")}
          </span>
        ) : null}
      </label>
      <button
        type="button"
        onClick={submit}
        disabled={!canSubmit}
        className="mt-2 rounded bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {pending ? t("saving") : t("setNewPassword")}
      </button>
      {error ? <p className="mt-2 text-xs text-red-700">{error}</p> : null}
    </div>
  );
}
