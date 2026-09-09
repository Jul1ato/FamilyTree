"use client";

import { useCallback, useEffect, useId, useRef, useState, useTransition } from "react";
import { useT } from "@/lib/i18n/context";
import type { TranslationFn } from "@/lib/i18n/translations";
import { Spinner } from "@/components/ui/Spinner";
import { Dialog } from "@/components/ui/Dialog";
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

// Only the fields the picker reads — the route hands back the gallery's
// full row shape (mimeType, dateTaken, ...) but this section has no use
// for the rest.
interface GalleryPhoto {
  id: string;
  storagePath: string;
  colorPath?: string | null;
  caption?: string | null;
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
    case "forbidden":
      return t("model3dErrorForbidden");
    case "unauthorized":
      return t("model3dErrorUnauthorized");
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

// "≈ N min" next to the status line, recomputed on every poll (and on the
// optimistic update from a fresh generate()). Anything under a minute
// stays silent — "≈ 0 min" reads as broken, not as "just started".
function elapsedMinutes(updatedAt: string | null): number | null {
  if (!updatedAt) return null;
  const started = new Date(updatedAt).getTime();
  if (Number.isNaN(started)) return null;
  const minutes = Math.round((Date.now() - started) / 60000);
  return minutes >= 1 ? minutes : null;
}

export function Model3dSection({
  treeId,
  personId,
  onOpenReunion,
}: {
  treeId: string;
  personId: string;
  // Present only once the drawer's own Weerzien gate (deceased + eligible
  // + not restricted) already passed — see the mount site in
  // PersonDrawer.tsx. The ready state's "View in Weerzien" link is simply
  // absent, never disabled, when it hasn't.
  onOpenReunion?: () => void;
}) {
  const t = useT();
  // Which person `presence` holds a fresh answer for. Gates rendering the
  // same way PhotoGallerySection's `loadedFor` does, so a switch between
  // two eligible people can't flash the previous one's status or thumbnail
  // for a frame.
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [loadFailed, setLoadFailed] = useState(false);
  const [presence, setPresence] = useState<Presence | null>(null);
  const [pending, startTransition] = useTransition();
  // Set only by a failed POST click (network error, or a body the presence
  // states above don't already cover) — presence.error from a stored
  // failed/stale row is shown separately, next to its own Retry.
  const [actionError, setActionError] = useState<string | null>(null);
  // Which button opened the photo-choice dialog, or null while it's
  // closed. "regenerate" is the only source that carries the offline
  // warning; both sources share the same grid + confirm.
  const [picker, setPicker] = useState<"action" | "regenerate" | null>(null);
  const pickerTitleId = useId();

  // The gallery-photo picker. Lazy and best-effort: fetched only while the
  // section offers a button that could open the dialog (see
  // offersPhotoAction below), and a failed fetch just leaves the grid
  // absent — generate() then omits photoId and the server falls back to
  // the first photo on its own.
  const [photos, setPhotos] = useState<GalleryPhoto[]>([]);
  const [selectedPhotoId, setSelectedPhotoId] = useState<string | null>(null);

  const shownPersonRef = useRef(personId);
  // Which person the photo prefetch has already attempted for — set
  // before the request lands, not after, so offersPhotoAction flipping
  // false-then-true again (e.g. a Retry click) can't fire a second one.
  const photosAttemptedRef = useRef<string | null>(null);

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
    setLoadFailed(false);
    setPicker(null);
    photosAttemptedRef.current = null;
    setPhotos([]);
    setSelectedPhotoId(null);
    (async () => {
      const data = await fetchPresence();
      if (cancelled || shownPersonRef.current !== personId) return;
      if (!data) {
        setLoadFailed(true);
        setLoadedFor(personId);
        return;
      }
      setPresence(data);
      setLoadedFor(personId);
    })();
    return () => {
      cancelled = true;
    };
  }, [personId, fetchPresence, loadAttempt]);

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

  // Failed and "stale in-flight" render the same way: a short message and
  // a Retry. presence.error is null for a merely stale row, so
  // errorMessage falls back to the generic line for it automatically.
  const showAsFailed =
    !!presence &&
    (presence.status === "failed" ||
      ((presence.status === "queued" || presence.status === "processing") &&
        presence.stale));

  // Any button that could open the choice dialog — Generate, Retry, or
  // Regenerate — earns the prefetch below. A ready head still counts
  // (Regenerate), an in-progress one doesn't (no button to press).
  const offersPhotoAction =
    !!presence && (presence.status === "none" || showAsFailed || presence.status === "ready");

  // Lazy, once-per-person, and silent on failure — the same shape as
  // PhotoGallerySection's own fetch, minus the retry banner: this is a
  // convenience, not something worth its own error state. Fetching as
  // soon as a button is on offer, rather than on the click itself, means
  // the dialog already has its grid the instant it opens — this app's
  // standing rule is that a slow action must never leave a click
  // unanswered.
  useEffect(() => {
    if (!offersPhotoAction || photosAttemptedRef.current === personId) return;
    photosAttemptedRef.current = personId;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/persons/${personId}/photos`, {
          cache: "no-store",
        });
        if (!res.ok) return;
        const body = (await res.json()) as { photos?: GalleryPhoto[] };
        if (cancelled || shownPersonRef.current !== personId) return;
        const list = body.photos ?? [];
        setPhotos(list);
        setSelectedPhotoId(list[0]?.id ?? null);
      } catch {
        // Degrade silently — generate() below omits photoId and the
        // server falls back to the first photo on its own.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [offersPhotoAction, personId]);

  // Grid earns its place only with an actual choice to make — one photo
  // needs none, and zero (or a failed prefetch) is not worth blocking on.
  const showGrid = photos.length >= 2;

  function openPicker(source: "action" | "regenerate") {
    setSelectedPhotoId(photos[0]?.id ?? null);
    setPicker(source);
  }

  function confirmPicker() {
    setPicker(null);
    generate();
  }

  function generate() {
    setActionError(null);
    const target = personId;
    const photoId = selectedPhotoId ?? undefined;
    startTransition(async () => {
      try {
        const res = await fetch(
          `/api/trees/${treeId}/ai/reunion/model3d/generate`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ personId: target, photoId }),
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

  if (loadedFor !== personId) return null;
  if (loadFailed) return (
    <section className="border-t border-neutral-100 px-4 pt-3 pb-4">
      <SectionHeader>{t("model3dSectionTitle")}</SectionHeader>
      <p role="alert" className="text-xs text-red-700">
        {t("reunionModelFailed")}{" "}
        <button type="button" className="underline" onClick={() => setLoadAttempt((n) => n + 1)}>
          {t("model3dRetry")}
        </button>
      </p>
    </section>
  );
  if (!presence) return null;

  const elapsed = inProgress ? elapsedMinutes(presence.updatedAt) : null;
  const statusCopy =
    presence.status === "queued" ? t("model3dQueued") : t("model3dProcessing");

  return (
    // Own top rule, like every other lazy section in the drawer — a
    // wrapper div in PersonDrawer would outlive a section that hides
    // itself, left behind as a stray hairline.
    <section className="border-t border-neutral-100 px-4 pt-3 pb-4">
      <SectionHeader>{t("model3dSectionTitle")}</SectionHeader>

      <div className="flex items-start gap-3">
        {presence.status === "ready" && presence.previewUrl ? (
          // The sepia render earns a warmer frame than a flat grey ring.
          // ft-fade-in (globals.css, already used for panel/toolbar
          // reveals) takes the edge off the processing→ready flip without
          // introducing a new transition of our own.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={presence.previewUrl}
            alt=""
            className="ft-fade-in h-20 w-20 shrink-0 rounded-lg object-cover ring-2 ring-amber-200/60"
          />
        ) : null}

        <div className="min-w-0 flex-1 space-y-1.5">
          {presence.status === "none" ? (
            <button
              type="button"
              onClick={() => (showGrid ? openPicker("action") : generate())}
              disabled={pending}
              className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-neutral-200 px-3 text-xs font-medium text-neutral-600 transition-colors hover:bg-neutral-50 hover:text-neutral-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {pending ? <Spinner size="xs" tone="neutral" /> : null}
              {t("model3dGenerate")}
            </button>
          ) : inProgress ? (
            <>
              <div className="flex flex-wrap items-center gap-x-1.5 text-xs font-medium text-neutral-600">
                <Spinner size="xs" tone="neutral" />
                <span>{statusCopy}</span>
                {elapsed !== null ? (
                  <span className="font-normal text-neutral-400">
                    {t("model3dElapsed", { n: elapsed })}
                  </span>
                ) : null}
              </div>
              {/* Indeterminate — there is no percentage to report, only
                  that the job is still alive. The sweep reuses ft-shimmer
                  (globals.css, already driving the Skeleton component)
                  rather than Tailwind's animate-pulse blink, so it reads
                  as the same "quietly working" idiom as the rest of the
                  app instead of a second, competing loading style. */}
              <div
                role="progressbar"
                aria-busy="true"
                aria-label={statusCopy}
                className="relative h-1 w-full overflow-hidden rounded-full bg-neutral-100"
              >
                <div
                  aria-hidden
                  className="absolute inset-0 rounded-full"
                  style={{
                    background:
                      "linear-gradient(90deg, transparent 0%, rgba(163,163,163,0.9) 50%, transparent 100%)",
                    animation: "ft-shimmer 1.6s ease-in-out infinite",
                  }}
                />
              </div>
            </>
          ) : showAsFailed ? (
            // Message + inline Retry in one banner, the same shape as
            // PhotoGallerySection's photosLoadFailed row.
            <div className="rounded border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-800">
              {errorMessage(presence.error, t) ?? t("model3dErrorGeneric")}{" "}
              <button
                type="button"
                onClick={() => (showGrid ? openPicker("action") : generate())}
                disabled={pending}
                className="font-medium underline underline-offset-2 hover:text-amber-900 disabled:no-underline disabled:opacity-60"
              >
                {t("model3dRetry")}
              </button>
            </div>
          ) : presence.status === "ready" ? (
            <>
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-green-700">
                <span className="h-1.5 w-1.5 rounded-full bg-green-600" aria-hidden />
                {t("model3dActive")}
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                {onOpenReunion ? (
                  <button
                    type="button"
                    onClick={onOpenReunion}
                    className="text-[11px] font-medium text-neutral-600 underline underline-offset-2 hover:text-neutral-900"
                  >
                    {t("model3dViewInReunion")}
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => openPicker("regenerate")}
                  disabled={pending}
                  className={btnSecondaryCls}
                >
                  {t("model3dRegenerate")}
                </button>
              </div>
            </>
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

      {actionError ? (
        <p role="alert" className="mt-1.5 text-[11px] text-red-700">{actionError}</p>
      ) : null}

      {/* Earns its place only in the one state with nothing else on the
          screen yet — failed/stale already has its own banner, and ready
          already has the badge. */}
      {presence.status === "none" ? (
        <p className="mt-2 text-[11px] text-neutral-500">{t("model3dCaption")}</p>
      ) : null}

      {/* The one confirm pattern for Generate/Retry (only when there's an
          actual choice — see showGrid) and Regenerate (always, for its
          offline warning). Grid content is already in state by the time
          this opens — see the prefetch effect above. */}
      <Dialog
        open={picker !== null}
        onClose={() => setPicker(null)}
        labelledBy={pickerTitleId}
      >
        <div className="p-4 text-sm">
          <div id={pickerTitleId} className="mb-1 text-base font-semibold text-neutral-900">
            {t(showGrid ? "model3dChoosePhotoTitle" : "model3dRegenerateTitle")}
          </div>
          {showGrid ? (
            <p className="mb-3 text-xs text-neutral-500">
              {t("model3dChoosePhotoHint")}
            </p>
          ) : null}

          {showGrid ? (
            <div className="mb-3 grid grid-cols-3 gap-2 sm:grid-cols-4">
              {photos.map((photo) => {
                const selected = (selectedPhotoId ?? photos[0].id) === photo.id;
                return (
                  <button
                    key={photo.id}
                    type="button"
                    onClick={() => setSelectedPhotoId(photo.id)}
                    aria-pressed={selected}
                    title={photo.caption ?? undefined}
                    className="rounded-md focus:outline-none focus:ring-2 focus:ring-neutral-300"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={`/api/photos/${photo.colorPath ?? photo.storagePath}`}
                      alt={photo.caption ?? ""}
                      className={`aspect-square w-full cursor-pointer rounded-md object-cover ${
                        selected ? "ring-2 ring-neutral-800" : "ring-1 ring-neutral-200"
                      }`}
                    />
                  </button>
                );
              })}
            </div>
          ) : null}

          {picker === "regenerate" ? (
            <p className="mb-3 text-[11px] text-amber-700">
              {t("model3dRegenerateWarning")}
            </p>
          ) : null}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setPicker(null)}
              disabled={pending}
              className={btnSecondaryCls}
            >
              {t("cancel")}
            </button>
            <button
              type="button"
              onClick={confirmPicker}
              disabled={pending}
              className={btnPrimaryCls}
            >
              {t("model3dDialogGenerate")}
            </button>
          </div>
        </div>
      </Dialog>
    </section>
  );
}
