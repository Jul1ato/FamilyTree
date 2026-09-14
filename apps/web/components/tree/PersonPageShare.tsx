"use client";

import { useId, useState } from "react";
import { Dialog } from "@/components/ui/Dialog";
import { useT } from "@/lib/i18n/context";

export function PersonPageShare({ treeId, personId }: { treeId: string; personId: string }) {
  const t = useT();
  const titleId = useId();
  const [url, setUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const [sharing, setSharing] = useState(false);
  const buttonClass = "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400 disabled:opacity-50";

  return <>
    <button type="button" className={buttonClass} onClick={() => {
      setUrl(new URL(`/t/${treeId}/persons/${personId}`, window.location.origin).href);
      setCopied(false);
      setFailed(false);
    }}>{t("personSharePage")}</button>
    <Dialog open={!!url} onClose={() => setUrl("")} labelledBy={titleId} size="md">
      <div className="space-y-4 p-5">
        <div className="flex items-center justify-between gap-3">
          <h2 id={titleId} className="text-lg font-semibold text-neutral-900">{t("personSharePage")}</h2>
          <button type="button" className={buttonClass} onClick={() => setUrl("")}>{t("shareBranchClose")}</button>
        </div>
        <p className="text-sm leading-relaxed text-neutral-600">{t("personShareAccess")}</p>
        <label className="block text-xs font-medium text-neutral-500">
          {t("personShareLink")}
          <input readOnly value={url} onFocus={(event) => event.target.select()}
            className="mt-2 w-full rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-2.5 text-sm text-neutral-800 focus:outline-none focus:ring-2 focus:ring-neutral-400" />
        </label>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={buttonClass} onClick={async () => {
            setFailed(false);
            try { await navigator.clipboard.writeText(url); setCopied(true); }
            catch { setCopied(false); setFailed(true); }
          }}>{copied ? t("shareBranchCopied") : t("personCopyLink")}</button>
          <a className={buttonClass} href={`mailto:?subject=${encodeURIComponent(t("personSharePage"))}&body=${encodeURIComponent(`${t("personShareAccess")}\n\n${url}`)}`}>{t("shareEmailSend")}</a>
          {url && typeof navigator.share === "function" ? <button type="button" disabled={sharing} className={buttonClass} onClick={async () => {
            setSharing(true);
            setFailed(false);
            try { await navigator.share({ title: t("personSharePage"), url }); }
            catch (error) { if (!(typeof error === "object" && error !== null && "name" in error && error.name === "AbortError")) setFailed(true); }
            finally { setSharing(false); }
          }}>{t("personShareVia")}</button> : null}
        </div>
        <p role="status" className="text-sm text-neutral-600">{failed ? t("personShareFallback") : copied ? t("shareBranchCopied") : ""}</p>
      </div>
    </Dialog>
  </>;
}
