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
    <figure className="ft-reunion-enter pointer-events-auto absolute bottom-6 left-6 z-10 w-52 max-w-[38vw]">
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
        {photo.caption || photo.dateTaken ? (
          <figcaption className="mt-1.5 px-0.5 text-[10px] leading-snug text-neutral-700">
            {photo.caption ? <span className="break-words">{photo.caption}</span> : null}
            {photo.dateTaken ? (
              <span className="mt-0.5 block text-neutral-500">{photo.dateTaken}</span>
            ) : null}
          </figcaption>
        ) : null}
      </div>
    </figure>
  );
}
