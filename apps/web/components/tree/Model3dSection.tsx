"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { useT } from "@/lib/i18n/context";
import type { TranslationFn } from "@/lib/i18n/translations";
import { Spinner } from "@/components/ui/Spinner";
import { SectionHeader, btnPrimaryCls, btnSecondaryCls } from "./PersonDrawer";

// Generation tier of Weerzien Phase E: lets an owner/admin queue the 3D
// head the viewing tier displays. Sibling to PhotoGallerySection and
// MedicalSection in structure (one lazy per-person fetch, a
// shownPersonRef guard against a stale response landing under the wrong
// person after a drawer switch) but with a poll layered on top, because
// unlike a photo upload this job finishes minutes later on someone else's
// infrastructure.

type Model3dStatus = "none" | "queued" | "processing" | "ready" | "failed";

interface Presence {
  url: string | null;
  status: Model3dStatus;
  error: string | null;
  stale: boolean;
  previewUrl: string | null;
  updatedAt: string | null;
}

const POLL_MS = 5000;

// The fixed error vocabulary the server can hand back — the generate
// route's own codes, plus lib/ai/model3d.ts's MODEL3D_ERRORS as read back
// through presence. no_face and quality_gate get their own line because
// they point the admin at something fixable (pick a different first
// photo); every other pipeline failure collapses into one "try again" —
// there is nothing more specific for a person to do about a Modal crash
// or a failed upload.
function errorMessage(code: string | null, t: TranslationFn): string | null {
  switch (code) {
    case null:
      return null;
    case "no_photo":
      return t("model3dErrorNoPhoto");
    case "already_running":
      return t("model3dErrorAlreadyRunning");
    case "rate_limited":
      return t("model3dErrorRateLimited");
    case "not_configured":
      return t("model3dErrorNotConfigured");
    case "disabled":
      return t("model3dErrorDisabled");
    case "no_face":
      return t("model3dErrorNoFace");
    case "quality_gate":
      return t("model3dErrorQualityGate");
    case "pipeline_error":
    case "source_download_failed":
    case "upload_failed":
    case "upload_missing":
    case "trigger_failed":
      return t("model3dErrorGenerationFailed");
    default:
      return t("model3dErrorGeneric");
  }
}

export function Model3dSection({
  treeId,
  personId,
}: {
  treeId: string;
  personId: string;
}) {
  const t = useT();
  // Which person `presence` holds a fresh answer for. Gates rendering the
  // same way PhotoGallerySection's `loadedFor` does, so a switch between
  // two eligible people can't flash the previous one's status or thumbnail
  // for a frame.
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [presence, setPresence] = useState<Presence | null>(null);
  const [pending, startTransition] = useTransition();
  // Set only by a failed POST click (network error, or a body the presence
  // states above don't already cover) — presence.error from a stored
  // failed/stale row is shown separately, next to its own Retry.
  const [actionError, setActionError] = useState<string | null>(null);

  const shownPersonRef = useRef(personId);

  const fetchPresence = useCallback(async (): Promise<Presence | null> => {
    try {
      const res = await fetch(
        `/api/trees/${treeId}/ai/reunion/model3d?personId=${personId}`,
        { cache: "no-store" }
      );
      if (!res.ok) return null;
      return (await res.json()) as Presence;
    } catch {
      return null;
    }
  }, [treeId, personId]);

  useEffect(() => {
    let cancelled = false;
    shownPersonRef.current = personId;
    setLoadedFor(null); // eslint-disable-line react-hooks/set-state-in-effect
    setActionError(null);
    (async () => {
      const data = await fetchPresence();
      // A failed initial fetch leaves loadedFor unset, which just keeps
      // the section invisible rather than showing a stale or guessed
      // status for a person it never confirmed anything about.
      if (cancelled || !data || shownPersonRef.current !== personId) return;
      setPresence(data);
      setLoadedFor(personId);
    })();
    return () => {
      cancelled = true;
    };
  }, [personId, fetchPresence]);

  // A stale queued/processing row is a job that died without saying so
  // (see isModelStale) — it is shown as failed below, not polled forever.
  const inProgress =
    !!presence &&
    (presence.status === "queued" || presence.status === "processing") &&
    !presence.stale;

  // Polls only while a job is actually in flight, and only for as long as
  // this component and that state both hold — the dependency on
  // `inProgress` tears the interval down the instant either stops being
  // true, whether that's an unmount or the job landing.
  useEffect(() => {
    if (!inProgress) return;
    const id = setInterval(async () => {
      const data = await fetchPresence();
      // A single missed poll shouldn't blank out a known-good state —
      // wait for the next tick instead of clearing it.
      if (!data || shownPersonRef.current !== personId) return;
      setPresence(data);
    }, POLL_MS);
    return () => clearInterval(id);
  }, [inProgress, fetchPresence, personId]);

  function generate() {
    setActionError(null);
    const target = personId;
    startTransition(async () => {
      try {
        const res = await fetch(
          `/api/trees/${treeId}/ai/reunion/model3d/generate`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ personId: target }),
          }
        );
        if (shownPersonRef.current !== target) return;
        const body = (await res.json().catch(() => null)) as
          | { ok?: boolean; status?: string; error?: string }
          | null;
        // 200 and 409 both mean a job is now running — 409 just means
        // somebody else's click won the race. Either way the right move
        // is to fall into the same polling state, not to report the race
        // itself as a failure.
        if ((res.ok && body?.ok) || res.status === 409) {
          setPresence((prev) => ({
            url: prev?.url ?? null,
            status: "queued",
            error: null,
            stale: false,
            previewUrl: prev?.previewUrl ?? null,
            updatedAt: new Date().toISOString(),
          }));
          return;
        }
        setActionError(errorMessage(body?.error ?? null, t) ?? t("model3dErrorGeneric"));
      } catch {
        if (shownPersonRef.current === target) setActionError(t("model3dErrorGeneric"));
      }
    });
  }

  if (loadedFor !== personId || !presence) return null;

  // Failed and "stale in-flight" render the same way: a short message and
  // a Retry. presence.error is null for a merely stale row, so
  // errorMessage falls back to the generic line for it automatically.
  const showAsFailed =
    presence.status === "failed" ||
    ((presence.status === "queued" || presence.status === "processing") &&
      presence.stale);

  return (
    // Own top rule, like every other lazy section in the drawer — a
    // wrapper div in PersonDrawer would outlive a section that hides
    // itself, left behind as a stray hairline.
    <section className="border-t border-neutral-100 px-4 pt-3 pb-4">
      <SectionHeader>{t("model3dSectionTitle")}</SectionHeader>

      <div className="flex items-center gap-3">
        {presence.status === "ready" && presence.previewUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={presence.previewUrl}
            alt=""
            className="h-16 w-16 shrink-0 rounded-md object-cover ring-1 ring-neutral-200"
          />
        ) : null}

        <div className="min-w-0 flex-1">
          {presence.status === "none" ? (
            <button
              type="button"
              onClick={generate}
              disabled={pending}
              className={btnPrimaryCls}
            >
              {pending ? <Spinner size="xs" tone="white" /> : null}
              {t("model3dGenerate")}
            </button>
          ) : inProgress ? (
            <span className="inline-flex items-center gap-1.5 rounded-md bg-neutral-100 px-2 py-1 text-xs font-medium text-neutral-600">
              <Spinner size="xs" tone="neutral" />
              {t("model3dGenerating")}
            </span>
          ) : showAsFailed ? (
            // Message + inline Retry in one banner, the same shape as
            // PhotoGallerySection's photosLoadFailed row.
            <div className="rounded border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-800">
              {errorMessage(presence.error, t) ?? t("model3dErrorGeneric")}{" "}
              <button
                type="button"
                onClick={generate}
                disabled={pending}
                className="font-medium underline underline-offset-2 hover:text-amber-900 disabled:no-underline disabled:opacity-60"
              >
                {t("model3dRetry")}
              </button>
            </div>
          ) : presence.status === "ready" ? (
            <button
              type="button"
              onClick={generate}
              disabled={pending}
              className={btnSecondaryCls}
            >
              {pending ? <Spinner size="xs" tone="neutral" /> : null}
              {t("model3dRegenerate")}
            </button>
          ) : null}
        </div>
      </div>

      {/* A failed regenerate restores the previous head rather than
          leaving the person with nothing — worth a line so an admin who
          notices the head didn't change knows it wasn't a no-op. */}
      {presence.status === "ready" && presence.error ? (
        <p className="mt-1.5 text-[11px] text-neutral-500">
          {t("model3dRegenFailedKept")}
        </p>
      ) : null}
      {presence.status === "ready" ? (
        <p className="mt-1.5 text-[11px] text-amber-700">
          {t("model3dRegenerateWarning")}
        </p>
      ) : null}

      {actionError ? (
        <p className="mt-1.5 text-[11px] text-red-700">{actionError}</p>
      ) : null}

      <p className="mt-2 text-[11px] text-neutral-500">{t("model3dCaption")}</p>
    </section>
  );
}
