"use client";

import { useT } from "@/lib/i18n/context";
import type { ReunionPhotoRef } from "@/lib/ai/reunion";

// A photograph the ancestor chose to show you.
//
// It drifts in at the edge of the scene rather than interrupting the
// transcript, because that is what it is: something held up mid-sentence,
// not an attachment. Dismissible, and replaced rather than stacked — two
// photographs at once is a gallery, and there is already a gallery.

export function PhotoDrift({
  photo,
  onDismiss,
}: {
  photo: ReunionPhotoRef;
  onDismiss: () => void;
}) {
  const t = useT();

  return (
    // Upper-left: the conversation now floats over the whole lower band
    // of the scene, so an edge that stays clear of it is up here.
    <figure className="ft-reunion-enter pointer-events-auto absolute left-5 top-5 z-20 w-52 max-w-[38vw]">
      <div className="relative rounded-sm bg-amber-50/90 p-2 pb-3 shadow-2xl shadow-black/60 ring-1 ring-black/20">
        <button
          type="button"
          onClick={onDismiss}
          aria-label={t("photoClose")}
          title={t("photoClose")}
          className="absolute -right-2 -top-2 inline-flex h-6 w-6 items-center justify-center rounded-full bg-neutral-900/80 text-sm text-white transition-colors hover:bg-neutral-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-200"
        >
          ×
        </button>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={photo.url}
          alt={photo.caption ?? ""}
          draggable={false}
          className="block w-full select-none rounded-[1px] object-contain"
        />
        {photo.caption || photo.dateTaken || photo.colorized ? (
          <figcaption className="mt-1.5 px-0.5 text-[10px] leading-snug text-neutral-700">
            {photo.caption ? <span className="break-words">{photo.caption}</span> : null}
            {photo.dateTaken ? (
              <span className="mt-0.5 block text-neutral-500">{photo.dateTaken}</span>
            ) : null}
            {/* The scene is the one place a family is shown a colourised
                photograph without having asked for it, which makes it the
                last place the badge may be missing. Same words as the
                gallery's, so it reads as the same claim and not as a
                different one. */}
            {photo.colorized ? (
              <span className="mt-1 inline-block rounded-sm bg-neutral-900/[0.07] px-1.5 py-px text-[9px] uppercase tracking-[0.08em] text-neutral-500">
                {t("photoAiColorBadge")}
              </span>
            ) : null}
          </figcaption>
        ) : null}
      </div>
    </figure>
  );
}
