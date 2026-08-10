"use client";

import { useState, type FormEvent } from "react";
import { useT } from "@/lib/i18n/context";

// Shown instead of the tree/print output when a view-link's password
// hasn't been unlocked yet in this browser (see lib/tree/share-password.ts
// for how the unlock cookie works). A right answer reloads the page,
// which re-runs the server component's own sharePasswordOk() check and
// renders the real content — there's no client-side state to thread
// through beyond that.
export function PasswordGate({ code }: { code: string }) {
  const t = useT();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<"wrong" | "rate_limited" | "failed" | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!password) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/share/${code}/unlock`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      if (res.ok) {
        window.location.reload();
        return;
      }
      if (res.status === 403) setError("wrong");
      else if (res.status === 429) setError("rate_limited");
      else setError("failed");
    } catch {
      setError("failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center p-6">
      <form
        onSubmit={submit}
        className="rounded border border-neutral-200 bg-white p-4"
      >
        <h1 className="text-lg font-semibold text-neutral-900">{t("shareUnlockTitle")}</h1>
        <p className="mt-2 text-sm text-neutral-600">{t("shareUnlockBody")}</p>
        <label className="mt-3 block text-xs text-neutral-600" htmlFor="share-unlock-password">
          {t("shareUnlockPasswordLabel")}
        </label>
        <input
          id="share-unlock-password"
          type="password"
          autoFocus
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            setError(null);
          }}
          className="mt-1 w-full rounded border border-neutral-300 px-3 py-1.5 text-sm outline-none focus:border-neutral-600"
        />
        <button
          type="submit"
          disabled={busy || !password}
          className="mt-3 w-full rounded-md bg-neutral-900 px-3 py-1.5 text-[13px] font-medium text-white hover:bg-neutral-700 disabled:opacity-50"
        >
          {busy ? t("shareUnlockBusy") : t("shareUnlockSubmit")}
        </button>
        {error === "wrong" ? (
          <p className="mt-2 text-[12px] text-red-700">{t("shareUnlockWrong")}</p>
        ) : error === "rate_limited" ? (
          <p className="mt-2 text-[12px] text-red-700">{t("shareUnlockRateLimited")}</p>
        ) : error === "failed" ? (
          <p className="mt-2 text-[12px] text-red-700">{t("shareUnlockFailed")}</p>
        ) : null}
      </form>
    </main>
  );
}
