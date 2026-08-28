"use client";

import { useRef, useState } from "react";
import { useT } from "@/lib/i18n/context";
import type { TranslationFn } from "@/lib/i18n/translations";
import { compressImageForUpload } from "@/lib/image";
import { uploadRecordScan } from "@/app/t/[treeId]/records/actions";
import type { ReviewPlan } from "@/lib/records/plan";

// Pick a photo of a certificate, get a review plan back.
//
// Two numbers do the work here and both are load-bearing:
//
//   * 2400px on the long edge. Enough to read a nineteenth-century
//     clerk's hand — 1600, which is fine for the photo gallery, loses
//     exactly the strokes that distinguish a doubtful letter — and small
//     enough that one image costs roughly 3.5–4.8k input tokens rather
//     than the several times that a raw 12-megapixel phone photo would.
//
//   * 4 MB after compression. Vercel rejects a request body over 4.5 MB
//     before the server action ever runs, and a rejection at that layer
//     arrives as an opaque failure. Refusing here means the person is
//     told what happened and what to do about it.
//
// Compression is best-effort: a browser that cannot decode the file falls
// back to sending the original, which the action then checks itself.

interface Props {
  treeId: string;
  /** Whose drawer the reviewer came from, if any. Floats them up the lists. */
  hintPersonId?: string | null;
  onExtracted: (plan: ReviewPlan, scanUrl: string) => void;
}

const MAX_EDGE = 2400;
const MAX_BYTES = 4 * 1024 * 1024;
const ACCEPTED = ["image/jpeg", "image/png", "image/webp"];

type Stage = "idle" | "uploading" | "extracting";

export function RecordScanUploader({ treeId, hintPersonId, onExtracted }: Props) {
  const t = useT();
  const [stage, setStage] = useState<Stage>("idle");
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  async function handle(file: File) {
    setError(null);
    if (!ACCEPTED.includes(file.type)) {
      setError(t("recBadType"));
      return;
    }

    setStage("uploading");
    try {
      let blob: Blob = file;
      let mime = file.type;
      try {
        blob = await compressImageForUpload(file, { maxEdge: MAX_EDGE });
        mime = "image/webp";
      } catch {
        // Left as the original: the action validates type and size too,
        // and an un-shrinkable file is better sent than refused twice.
        blob = file;
        mime = file.type;
      }
      if (blob.size > MAX_BYTES) {
        setStage("idle");
        setError(t("recTooLarge"));
        return;
      }

      const fd = new FormData();
      fd.append("file", new File([blob], "scan", { type: mime }));
      const uploaded = await uploadRecordScan(treeId, fd);
      if (!uploaded.ok) {
        setStage("idle");
        setError(uploaded.message);
        return;
      }

      setStage("extracting");
      const res = await fetch(`/api/trees/${treeId}/ai/records/extract`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scanId: uploaded.scanId, hintPersonId: hintPersonId ?? null }),
      });
      // fetch follows redirects, so an expired session bounced to /login
      // arrives as a 200 page of HTML. Only the route's own answer counts.
      const body = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        refusal?: boolean;
        plan?: ReviewPlan;
      } | null;

      setStage("idle");
      if (!body || body.ok !== true) {
        setError(errorText(t, body?.error, res.status));
        return;
      }
      if (body.refusal) {
        setError(t("recRefusal"));
        return;
      }
      if (!body.plan) {
        setError(t("recExtractFailed"));
        return;
      }
      onExtracted(body.plan, `/api/record-scans/${uploaded.storagePath}`);
    } catch {
      setStage("idle");
      setError(t("recExtractFailed"));
    } finally {
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  const busy = stage !== "idle";

  return (
    <section className="rounded-lg border border-neutral-200 bg-white p-4">
      <h3 className="text-sm font-semibold text-neutral-900">{t("recUploadTitle")}</h3>
      <p className="mt-1 text-xs text-neutral-500">{t("recUploadHelp")}</p>

      <div className="mt-3 flex items-center gap-3">
        <button
          type="button"
          disabled={busy}
          onClick={() => inputRef.current?.click()}
          className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {stage === "uploading"
            ? t("recUploading")
            : stage === "extracting"
              ? t("recExtracting")
              : t("recChooseFile")}
        </button>
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPTED.join(",")}
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void handle(file);
          }}
        />
        {stage === "extracting" ? (
          <span className="text-xs italic text-neutral-500">{t("recExtractingHint")}</span>
        ) : null}
      </div>

      {error ? (
        <p role="status" className="mt-3 text-[13px] text-red-700">
          {error}
        </p>
      ) : null}
    </section>
  );
}

/**
 * The routes answer with a short machine code rather than prose, so the
 * wording stays here in the language the reader chose. Anything
 * unrecognised falls through to the generic failure — a new server-side
 * code should never surface as a blank line.
 */
export function errorText(
  t: TranslationFn,
  error: string | undefined,
  status: number
): string {
  if (error === "rate_limited") return t("recRateLimited");
  if (error === "daily_limit") return t("recDailyLimit");
  if (error === "not_configured") return t("aiNotConfigured");
  if (error === "living_person") return t("recLivingPerson");
  if (error === "no_providers") return t("recNoProviders");
  if (error === "provider_unavailable") return t("findsResolveFailed");
  if (error === "hint_decided") return t("findsAlreadyHandled");
  if (error === "scan_unreadable") return t("recScanUnreadable");
  if (error === "forbidden" || status === 403) return t("aiForbidden");
  if (error === "unauthorized" || status === 401) return t("aiSignedOut");
  return t("recExtractFailed");
}
