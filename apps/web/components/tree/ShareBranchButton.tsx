"use client";

import { useState } from "react";
import { useT } from "@/lib/i18n/context";
import { createBranchShare } from "@/app/t/[treeId]/members/actions";

// "Share this branch" — mints a read-only link to the branch currently on
// screen and shows it, ready to be pasted into an email.
//
// Only offered to owners and admins, and the server action re-checks that
// (plus a second-factor step-up) rather than believing this component.
// The warning is not fine print: the link is a capability, and the person
// pressing this button is usually the oldest member of the family, not
// the one who thinks in terms of capabilities.
export function ShareBranchButton({
  treeId,
  rootPersonId,
  gensDown,
  membersHref,
}: {
  treeId: string;
  rootPersonId: string;
  gensDown: number;
  membersHref: string;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function create() {
    setBusy(true);
    setError(null);
    try {
      const res = await createBranchShare(treeId, rootPersonId, gensDown);
      if (res.ok) setUrl(res.share.url);
      else setError(res.message);
    } catch {
      setError(t("shareBranchFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => {
          // Each opening is about the branch on screen right now, which
          // may not be the one the last link was for.
          setOpen((o) => !o);
          setUrl(null);
          setError(null);
          setCopied(false);
        }}
        aria-expanded={open}
        className="rounded-md border border-neutral-300 bg-white px-2.5 py-1 text-[13px] text-neutral-700 transition-colors hover:border-neutral-400 hover:bg-neutral-50"
      >
        {t("shareBranchButton")}
      </button>

      {open ? (
        <div className="absolute right-0 top-full z-40 mt-1 w-96 rounded-md border border-neutral-200 bg-white p-3 text-[13px] shadow-lg">
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-medium text-neutral-900">
              {t("shareBranchTitle")}
            </span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-[12px] text-neutral-500 hover:text-neutral-900"
            >
              {t("shareBranchClose")}
            </button>
          </div>
          <p className="mt-1.5 text-[12px] leading-relaxed text-neutral-600">
            {t("shareBranchIntro")}
          </p>

          {url ? (
            <>
              <div className="mt-2.5 flex items-center gap-1.5">
                <input
                  readOnly
                  value={url}
                  onFocus={(e) => e.currentTarget.select()}
                  className="min-w-0 flex-1 rounded border border-neutral-300 bg-neutral-50 px-2 py-1 font-mono text-[11px] text-neutral-700"
                />
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(url);
                      setCopied(true);
                    } catch {
                      // Clipboard blocked (insecure context, or the user
                      // said no). The link is on screen and selectable,
                      // so there is nothing to recover from.
                    }
                  }}
                  className="shrink-0 rounded-md bg-neutral-900 px-2.5 py-1 text-[12px] font-medium text-white hover:bg-neutral-700"
                >
                  {copied ? t("shareBranchCopied") : t("shareBranchCopy")}
                </button>
              </div>
              <a
                href={url}
                target="_blank"
                rel="noopener"
                className="mt-1.5 inline-block text-[12px] text-neutral-500 underline hover:text-neutral-900"
              >
                {t("shareBranchOpen")}
              </a>
            </>
          ) : (
            <button
              type="button"
              onClick={create}
              disabled={busy}
              className="mt-2.5 rounded-md bg-neutral-900 px-3 py-1.5 text-[12px] font-medium text-white hover:bg-neutral-700 disabled:opacity-50"
            >
              {busy ? t("shareBranchCreating") : t("shareBranchCreate")}
            </button>
          )}

          {error ? (
            <p className="mt-2 text-[12px] text-red-700">{error}</p>
          ) : null}

          <p className="mt-2.5 border-t border-neutral-100 pt-2 text-[11px] leading-relaxed text-neutral-500">
            {t("shareBranchWarning")}{" "}
            <a href={membersHref} className="underline hover:text-neutral-800">
              {t("shareBranchListTitle")}
            </a>
          </p>
        </div>
      ) : null}
    </div>
  );
}
