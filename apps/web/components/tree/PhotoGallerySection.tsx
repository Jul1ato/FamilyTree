"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import {
  deletePersonPhoto,
  reorderPersonPhotos,
  updatePersonPhoto,
  uploadPersonPhoto,
  type PersonPhotoEdits,
  type PersonPhotoRow,
} from "@/app/t/[treeId]/tree/[personId]/actions";
import { compressImageForUpload } from "@/lib/image";
import { useT } from "@/lib/i18n/context";
import { Spinner } from "@/components/ui/Spinner";
import {
  Field,
  FormError,
  PencilIcon,
  PlusIcon,
  SectionHeader,
  TrashIcon,
  btnPrimaryCls,
  btnSecondaryCls,
  inputCls,
} from "./PersonDrawer";

// The drawer's photo gallery. Structurally a clone of MedicalSection —
// same per-person lazy fetch, same loadedFor / errorFor / shownPersonRef
// guards against a slow response landing under the wrong person — with a
// thumbnail grid and a lightbox in place of the row list.
//
// Photos deliberately do not travel in the cached tree payload: a tree
// with a few thousand people would carry tens of thousands of rows
// nobody has opened. This fetches per person, like events and medical.

interface DrawerPhoto {
  id: string;
  storagePath: string;
  /** The colourised derivative (0068), or null when there isn't one. */
  colorPath?: string | null;
  mimeType: string;
  caption: string | null;
  dateTaken: string | null;
  sortOrder: number;
  createdAt: string;
  updatedAt?: string;
}

// Gallery photos are opened full-screen, so they get a much larger edge
// than the 512px avatars. Still roughly a 10× cut on a phone photo.
const GALLERY_MAX_EDGE = 1600;

function photoUrl(storagePath: string): string {
  return `/api/photos/${storagePath}`;
}

/**
 * The two variants of one photograph, stacked, with the colour one fading
 * over the original.
 *
 * There is exactly one TILE per photo, always — the colourisation is a
 * column on the row, not a row of its own, precisely so a gallery does
 * not silently double in length the day somebody turns the feature on.
 * This is what that one tile renders.
 *
 * `transition-opacity` on a single <img> whose `src` is swapped does
 * nothing at all — the browser has no old frame to interpolate from, so
 * the change lands as a hard pop the instant the new file decodes. The
 * reveal IS the product moment here, so both files are mounted and only
 * the top layer's opacity moves. It also means the colour variant is
 * already decoded by the time somebody presses the toggle, so the fade
 * starts immediately instead of after a network round trip.
 *
 * Falls back to a single image when there is no derivative, which is the
 * overwhelmingly common case and must not pay for any of this.
 */
function PhotoVariants({
  photo,
  showColor,
  alt,
  className,
  loading,
  onError,
}: {
  photo: DrawerPhoto;
  showColor: boolean;
  alt: string;
  className: string;
  loading?: "lazy" | "eager";
  onError?: () => void;
}) {
  /* eslint-disable @next/next/no-img-element */
  if (!photo.colorPath) {
    return (
      <img
        src={photoUrl(photo.storagePath)}
        alt={alt}
        loading={loading}
        className={className}
        onError={onError}
      />
    );
  }
  return (
    <>
      <img
        src={photoUrl(photo.storagePath)}
        alt={alt}
        loading={loading}
        className={className}
        onError={onError}
      />
      {/* No onError on this one, deliberately. It is mounted whether or
          not the toggle is on, so wiring it to the tile's broken-image
          state would mean a missing derivative object blanks the
          photograph that IS there. A colourisation that cannot load is
          worth nothing; the original is worth everything. */}
      <img
        src={photoUrl(photo.colorPath)}
        alt=""
        aria-hidden="true"
        loading={loading}
        className={`${className} absolute inset-0 transition-opacity duration-500 ${
          showColor ? "opacity-100" : "opacity-0"
        }`}
      />
    </>
  );
  /* eslint-enable @next/next/no-img-element */
}

/** Inferred colour is imagination, not record. It is labelled everywhere. */
function ColorBadge() {
  const t = useT();
  return (
    <span className="pointer-events-none absolute bottom-1 right-1 rounded bg-black/55 px-1 py-px text-[9px] font-medium uppercase tracking-wide text-white/90">
      {t("photoAiColorBadge")}
    </span>
  );
}

// Mirrors the RPC's ORDER BY (sort_order, created_at, id) so an
// optimistic insert or reorder lands where a refetch would have put it.
function comparePhotos(a: DrawerPhoto, b: DrawerPhoto): number {
  if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  return a.id < b.id ? -1 : 1;
}

function rowToDrawerPhoto(row: PersonPhotoRow): DrawerPhoto {
  return {
    id: row.id,
    storagePath: row.storagePath,
    colorPath: row.colorPath,
    mimeType: row.mimeType,
    caption: row.caption,
    dateTaken: row.dateTaken,
    sortOrder: row.sortOrder,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function PhotoGallerySection({
  treeId,
  personId,
  editing,
  canColorize = false,
  onSaved,
}: {
  treeId: string;
  personId: string;
  // Drawer-wide edit mode. Off = read-only: the grid and the lightbox
  // still work, but nothing can be added, captioned, moved or removed.
  editing: boolean;
  // The tree has colourising switched on, a Replicate key exists, and
  // this member may write. Triggering is editor+; SEEING the result is
  // not gated at all, which is why the toggle below does not check it.
  canColorize?: boolean;
  onSaved: () => void;
}) {
  const t = useT();
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [photos, setPhotos] = useState<DrawerPhoto[]>([]);
  const [errorFor, setErrorFor] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [, startDeleteTransition] = useTransition();
  const [actionError, setActionError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [, startUploadTransition] = useTransition();
  const [reordering, setReordering] = useState(false);
  const [, startReorderTransition] = useTransition();
  // Index into `photos`, or null when the lightbox is closed.
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  // Paths whose <img> failed. Tracked per path rather than as a boolean
  // so a replacement upload doesn't inherit a broken tile.
  const [brokenPaths, setBrokenPaths] = useState<string[]>([]);
  // Which variant the whole section is showing. Defaults to colour when
  // any photo has one: the colourised copy is why somebody turned this
  // on, and making them press a button to see it every time reads as the
  // feature not having worked.
  const [showColor, setShowColor] = useState(true);
  // Photo ids with a provider call in flight. A set rather than a single
  // id: a family working through an album will queue several, and each
  // resolves on its own.
  const [colorizing, setColorizing] = useState<string[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // The person currently on screen, readable from callbacks created for
  // an earlier one. Async work started before a person switch resolves
  // after it, and without this it would write one person's photos into
  // another's gallery.
  const shownPersonRef = useRef(personId);

  const refetch = useCallback(async () => {
    const target = personId;
    try {
      const res = await fetch(`/api/persons/${target}/photos`, { cache: "no-store" });
      if (!res.ok) return;
      const body = (await res.json()) as { photos: DrawerPhoto[] };
      if (shownPersonRef.current !== target) return;
      setPhotos(body.photos ?? []);
      setLoadedFor(target);
    } catch {
      // Swallow — silent refetch.
    }
  }, [personId]);

  // Colourise one photo. The route answers either with the finished
  // path or with `pending`, in which case the model is still running and
  // this polls the same route — the prediction id lives server-side, so a
  // poll costs nothing at the provider and a second press while one is in
  // flight is deduplicated there too.
  const colorize = useCallback(
    async (photoId: string) => {
      const target = personId;
      setActionError(null);
      setColorizing((prev) => (prev.includes(photoId) ? prev : [...prev, photoId]));
      const finish = (colorPath: string | null) => {
        if (shownPersonRef.current !== target) return;
        if (colorPath) {
          window.dispatchEvent(new CustomEvent('photos-changed',{detail:{treeId}}));
          setPhotos((prev) =>
            prev.map((p) => (p.id === photoId ? { ...p, colorPath } : p))
          );
          setShowColor(true);
        }
        setColorizing((prev) => prev.filter((id) => id !== photoId));
      };
      try {
        // Bounded so a provider that never finishes cannot leave a
        // spinner turning forever: ~3s x 60 is five minutes, well past
        // any honest colourisation.
        for (let attempt = 0; attempt < 60; attempt += 1) {
          const res = await fetch(`/api/trees/${treeId}/ai/photos/colorize`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ photoId }),
          });
          const body = (await res.json().catch(() => null)) as
            | { ok?: boolean; pending?: boolean; colorPath?: string | null; error?: string }
            | null;
          if (!res.ok) {
            if (shownPersonRef.current === target) {
              setActionError(
                body?.error === "colorize_disabled"
                  ? t("photoColorizeDisabled")
                  : // A deadline is not a failure: the prediction was
                    // dropped, nothing was written, and pressing again is
                    // the right next move. Saying "something went wrong"
                    // for it invites people to stop trying.
                  body?.error === "colorize_timeout"
                  ? t("photoColorizeTimeout")
                  : t("photoColorizeFailed")
              );
            }
            finish(null);
            return;
          }
          if (!body?.pending) {
            finish(body?.colorPath ?? null);
            return;
          }
          if (shownPersonRef.current !== target) {
            finish(null);
            return;
          }
          await new Promise((r) => setTimeout(r, 3000));
        }
        if (shownPersonRef.current === target) setActionError(t("photoColorizeFailed"));
        finish(null);
      } catch {
        if (shownPersonRef.current === target) setActionError(t("photoColorizeFailed"));
        finish(null);
      }
    },
    [treeId, personId, t]
  );


  useEffect(() => {
    let cancelled = false;
    shownPersonRef.current = personId;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPending(true);
    setEditingId(null);
    setActionError(null);
    setLightboxIndex(null);
    // Busy flags are per-person too. Leaving them set meant a failed
    // upload on one person left the Add button spinning and disabled on
    // every person opened afterwards.
    setUploading(false);
    setReordering(false);
    setDeletingId(null);
    (async () => {
      try {
        const res = await fetch(`/api/persons/${personId}/photos`, { cache: "no-store" });
        if (cancelled) return;
        if (!res.ok) {
          setErrorFor(personId);
          return;
        }
        const body = (await res.json()) as { photos: DrawerPhoto[] };
        if (cancelled) return;
        setPhotos(body.photos ?? []);
        setLoadedFor(personId);
        setErrorFor(null);
      } catch {
        if (!cancelled) setErrorFor(personId);
      } finally {
        if (!cancelled) setPending(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [personId, reloadKey]);

  // Lightbox keyboard control. Registered unconditionally (hooks can't
  // sit behind the early return below) and no-ops while closed. The
  // listener is re-registered when the count changes so ArrowRight can't
  // walk past the end using a stale length.
  const photoCount = photos.length;
  useEffect(() => {
    if (lightboxIndex === null) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopPropagation();
        setLightboxIndex(null);
      } else if (e.key === "ArrowLeft") {
        setLightboxIndex((i) => (i === null ? null : Math.max(0, i - 1)));
      } else if (e.key === "ArrowRight") {
        setLightboxIndex((i) => (i === null ? null : Math.min(photoCount - 1, i + 1)));
      }
    }
    // Capture phase: the drawer closes itself on Escape, and a bubbling
    // listener would let it swallow the key before the lightbox sees it —
    // one press would shut the whole panel instead of the image.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [lightboxIndex, photoCount]);

  const ready = loadedFor === personId;
  const failed = !ready && errorFor === personId;

  // Invisible until this person's rows are in, so the drawer doesn't
  // flash an empty gallery. A failed load is the exception — hiding the
  // section there would leave no header, no add button, and no hint that
  // anything went wrong.
  if (!ready && !failed) return null;
  // No photos and nobody editing: no section at all. Unlike the record
  // card there is nothing else in here — an empty gallery is a header
  // and the words "No photos yet", which is a paragraph to say the grid
  // below it is missing. Edit mode still shows the section with its
  // dashed upload target, so adding the first photo is one click from
  // where it always was.
  if (ready && !editing && photos.length === 0 && editingId === null) return null;

  function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const target = personId;
    setActionError(null);
    e.target.value = "";
    setUploading(true);
    startUploadTransition(async () => {
      try {
        // Resize + re-encode as WebP on the client, exactly as
        // AvatarUpload does. If compression fails for any reason we
        // upload the original and let the server's 5 MB cap decide.
        let body: Blob = file;
        let bodyName = file.name;
        let bodyType = file.type;
        try {
          const compressed = await compressImageForUpload(file, {
            maxEdge: GALLERY_MAX_EDGE,
          });
          body = compressed;
          bodyType = compressed.type || "image/webp";
          bodyName = file.name.replace(/\.[^.]+$/, "") + ".webp";
        } catch {
          // Leave body as-is.
        }
        const fd = new FormData();
        fd.append("file", new File([body], bodyName, { type: bodyType }));
        const result = await uploadPersonPhoto(treeId, target, fd);
        if (shownPersonRef.current !== target) return;
        if (result.ok) {
          window.dispatchEvent(new CustomEvent('photos-changed',{detail:{treeId}}));
          const row = result.photo;
          // Filter by id before appending. Switching away and back
          // mid-upload runs a refetch that already contains this row,
          // and appending blind produced two tiles with the same React
          // key — which then poisoned reorder with a duplicate id.
          setPhotos((prev) =>
            [...prev.filter((p) => p.id !== row.id), rowToDrawerPhoto(row)].sort(
              comparePhotos
            )
          );
          // Straight into the caption form: a photo with no caption is
          // the one thing nobody comes back to fill in later.
          setEditingId(row.id);
          onSaved();
        } else {
          setActionError(result.message);
        }
      } catch {
        // A server action rejects outright on a dropped connection, a
        // 500, or a stale action id after a deploy. Without this the
        // spinner ran forever and no error was ever shown.
        if (shownPersonRef.current === target) setActionError(t("photoUploadFailed"));
      } finally {
        setUploading(false);
      }
    });
  }

  function handleSaved(row: PersonPhotoRow) {
    window.dispatchEvent(new CustomEvent('photos-changed',{detail:{treeId}}));
    if (shownPersonRef.current !== personId) return;
    setPhotos((prev) =>
      prev.map((p) => (p.id === row.id ? rowToDrawerPhoto(row) : p)).sort(comparePhotos)
    );
    setEditingId(null);
    onSaved();
  }

  function handleRowDelete(id: string) {
    setActionError(null);
    setDeletingId(id);
    startDeleteTransition(async () => {
      try {
        const result = await deletePersonPhoto(treeId, id);
        if (shownPersonRef.current !== personId) return;
        if (result.ok || result.error === "not_found") {
          window.dispatchEvent(new CustomEvent('photos-changed',{detail:{treeId}}));
          setPhotos((prev) => prev.filter((p) => p.id !== id));
          setEditingId((cur) => (cur === id ? null : cur));
          setLightboxIndex(null);
        } else {
          setActionError(result.message);
        }
      } catch {
        if (shownPersonRef.current === personId) setActionError(t("photoActionFailed"));
      } finally {
        // In `finally` and outside the person guard so a tile can't be
        // left spinning forever after a rejected call or a person switch.
        setDeletingId(null);
      }
    });
  }

  function move(index: number, delta: number) {
    const target = index + delta;
    if (target < 0 || target >= photos.length) return;
    const next = photos.slice();
    [next[index], next[target]] = [next[target], next[index]];
    // Renumber locally so the grid settles immediately; the server is
    // told the same thing and a failure re-reads ground truth.
    const renumbered = next.map((p, i) => ({ ...p, sortOrder: i }));
    setPhotos(renumbered);
    setActionError(null);
    setReordering(true);
    startReorderTransition(async () => {
      try {
        const result = await reorderPersonPhotos(
          treeId,
          personId,
          renumbered.map((p) => p.id)
        );
        if (shownPersonRef.current !== personId) return;
        if (!result.ok) setActionError(result.message);
        else window.dispatchEvent(new CustomEvent('photos-changed',{detail:{treeId}}));
        // Refetch on success too, not only on failure. The reorder
        // writes sort_order on every row, and the updated_at trigger
        // fires for all of them — so every photo's CAS token is now
        // stale. Without this, the next caption save is rejected as a
        // phantom "someone else saved changes" and the typed caption is
        // thrown away with the form.
        await refetch();
      } catch {
        if (shownPersonRef.current === personId) {
          setActionError(t("photoActionFailed"));
          await refetch();
        }
      } finally {
        setReordering(false);
      }
    });
  }

  const anyColor = photos.some((p) => !!p.colorPath);
  const showAddButton = editing && !failed;
  const editingPhoto = photos.find((p) => p.id === editingId) ?? null;

  return (
    // Own top rule rather than a wrapper in the drawer, which would
    // outlive the section as a stray hairline when it hides itself.
    <section className="border-t border-neutral-100 px-4 pt-3 pb-4">
      <SectionHeader
        action={
          <div className="flex items-center gap-1">
            {anyColor ? (
              <button
                type="button"
                onClick={() => setShowColor((v) => !v)}
                aria-pressed={showColor}
                className="rounded px-1.5 py-0.5 text-[10px] font-medium text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900 focus:outline-none focus:ring-2 focus:ring-neutral-200"
              >
                {showColor ? t("photoOriginal") : t("photoInColor")}
              </button>
            ) : null}
            {showAddButton ? (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
              aria-label={t("addGalleryPhoto")}
              title={t("addGalleryPhoto")}
              className="inline-flex h-7 w-7 items-center justify-center rounded text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 focus:outline-none focus:ring-2 focus:ring-neutral-200 disabled:opacity-40"
            >
              {uploading ? (
                <Spinner size="xs" tone="neutral" />
              ) : (
                <PlusIcon className="h-3.5 w-3.5" />
              )}
            </button>
            ) : null}
          </div>
        }
      >
        {t("photosSection")}
      </SectionHeader>

      {/* style={{ display: 'none' }} is more reliable than className="hidden"
          across all CSS contexts */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        onChange={handleFile}
        style={{ display: "none" }}
      />

      {actionError ? (
        <div className="mb-2 rounded border border-red-200 bg-red-50 p-2 text-[11px] text-red-800">
          {actionError}
        </div>
      ) : null}

      {failed ? (
        <div className="rounded border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-800">
          {t("photosLoadFailed")}{" "}
          {/* The banner stays put while the retry runs — clearing the
              error first would drop the section out of the tree mid
              fetch, which reads as the button having broken the page. */}
          <button
            type="button"
            onClick={() => setReloadKey((k) => k + 1)}
            disabled={pending}
            className="font-medium underline underline-offset-2 hover:text-amber-900 disabled:no-underline disabled:opacity-60"
          >
            {pending ? t("loading") : t("retryLoad")}
          </button>
        </div>
      ) : photos.length === 0 ? (
        // Only reachable in edit mode — read mode with an empty gallery
        // returned null above, and a failed load took the branch before
        // this one.
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={uploading}
          className="flex w-full items-center justify-center gap-1.5 rounded-md border border-dashed border-neutral-300 px-3 py-4 text-xs text-neutral-500 hover:border-neutral-400 hover:bg-neutral-50 hover:text-neutral-700 focus:outline-none focus:ring-2 focus:ring-neutral-200 disabled:opacity-60"
        >
          {uploading ? (
            <Spinner size="xs" tone="neutral" label={t("uploadingPhoto")} />
          ) : (
            <PlusIcon className="h-3.5 w-3.5" />
          )}
          {uploading ? t("uploadingPhoto") : t("addGalleryPhoto")}
        </button>
      ) : (
        <ul className="grid grid-cols-3 gap-1.5">
          {photos.map((p, i) => (
            <PhotoTile
              key={p.id}
              photo={p}
              index={i}
              total={photos.length}
              editing={editing}
              showColor={showColor}
              // Already colourised photos offer nothing to press.
              onColorize={canColorize && !p.colorPath ? () => void colorize(p.id) : undefined}
              colorizing={colorizing.includes(p.id)}
              broken={brokenPaths.includes(p.storagePath)}
              busy={deletingId === p.id}
              reordering={reordering}
              onBroken={() =>
                setBrokenPaths((prev) =>
                  prev.includes(p.storagePath) ? prev : [...prev, p.storagePath]
                )
              }
              onOpen={() => setLightboxIndex(i)}
              onEdit={() => setEditingId(p.id)}
              onDelete={() => handleRowDelete(p.id)}
              onMove={(delta) => move(i, delta)}
            />
          ))}
        </ul>
      )}

      {/* One caption form at a time, below the grid rather than inside a
          tile: at 3 columns a tile is ~100px wide, which fits an image
          and nothing else. */}
      {editing && editingPhoto ? (
        <div className="mt-2">
          <PhotoCaptionForm
            treeId={treeId}
            photo={editingPhoto}
            onCancel={() => setEditingId(null)}
            onSaved={handleSaved}
            onConflict={async () => {
              await refetch();
              setEditingId(null);
            }}
          />
        </div>
      ) : null}

      {lightboxIndex !== null && photos[lightboxIndex] ? (
        <Lightbox
          photos={photos}
          index={lightboxIndex}
          showColor={showColor}
          onToggleColor={() => setShowColor((v) => !v)}
          onIndex={setLightboxIndex}
          onClose={() => setLightboxIndex(null)}
        />
      ) : null}
    </section>
  );
}

function PhotoTile({
  photo: p,
  index,
  total,
  editing,
  showColor,
  colorizing,
  broken,
  busy,
  reordering,
  onBroken,
  onOpen,
  onEdit,
  onDelete,
  onMove,
  onColorize,
}: {
  photo: DrawerPhoto;
  index: number;
  total: number;
  editing: boolean;
  showColor: boolean;
  colorizing: boolean;
  broken: boolean;
  busy: boolean;
  reordering: boolean;
  onBroken: () => void;
  onOpen: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onMove: (delta: number) => void;
  /** Absent when the tree has colourising off, or this one is done. */
  onColorize?: () => void;
}) {
  const t = useT();
  const [confirming, setConfirming] = useState(false);

  return (
    <li className="relative">
      <button
        type="button"
        onClick={onOpen}
        // Disabled under the confirmation overlay: it stays in the tab
        // order otherwise, so tabbing back and pressing Enter opened the
        // lightbox on top of a delete prompt the user had already
        // triggered, and closing it dropped them back onto "Yes, delete"
        // with no memory of why.
        disabled={confirming}
        title={p.caption ?? t("photoOpen")}
        aria-label={p.caption ?? t("photoOpen")}
        className="relative block aspect-square w-full overflow-hidden rounded-md border border-neutral-200 bg-neutral-100 focus:outline-none focus:ring-2 focus:ring-neutral-300"
      >
        {broken ? (
          <span className="flex h-full w-full items-center justify-center text-lg text-neutral-300">
            ?
          </span>
        ) : (
          // A slow crossfade rather than a swap: the reveal IS the
          // product moment, and at thumbnail size it is the only place
          // the change is legible at all.
          <PhotoVariants
            photo={p}
            showColor={showColor}
            alt={p.caption ?? ""}
            loading="lazy"
            className="h-full w-full object-cover"
            onError={onBroken}
          />
        )}
      </button>
      {showColor && p.colorPath && !broken ? <ColorBadge /> : null}

      {onColorize ? (
        <button
          type="button"
          onClick={onColorize}
          disabled={colorizing}
          title={colorizing ? t("photoColorizing") : t("photoColorize")}
          aria-label={colorizing ? t("photoColorizing") : t("photoColorize")}
          className="absolute bottom-1 right-1 inline-flex h-6 w-6 items-center justify-center rounded-full bg-black/45 text-[11px] text-white transition-colors hover:bg-black/70 focus:outline-none focus:ring-2 focus:ring-white/60 disabled:opacity-60"
        >
          {colorizing ? <Spinner size="xs" tone="white" /> : "\u25D0"}
        </button>
      ) : null}

      {p.caption ? (
        <div className="mt-0.5 truncate text-[10px] text-neutral-500" title={p.caption}>
          {p.caption}
        </div>
      ) : null}

      {editing ? (
        confirming ? (
          // Covers the tile rather than sitting beside it: there is no
          // room for two buttons next to a 100px thumbnail, and putting
          // the confirmation over the image makes it obvious which photo
          // is about to go.
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 rounded-md bg-white/95 p-1 text-center">
            <span className="text-[10px] leading-tight text-neutral-700">
              {t("confirmDeletePhoto")}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={onDelete}
                disabled={busy}
                className="rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-medium text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:bg-red-300"
              >
                {busy ? <Spinner size="xs" tone="white" /> : t("yesDelete")}
              </button>
              <button
                type="button"
                onClick={() => setConfirming(false)}
                disabled={busy}
                className="rounded border border-neutral-300 bg-white px-1.5 py-0.5 text-[10px] text-neutral-700 hover:bg-neutral-50 disabled:cursor-not-allowed"
              >
                {t("cancel")}
              </button>
            </div>
          </div>
        ) : (
          // pointer-events-none on the strip, auto on the buttons. The
          // toolbar spans the full tile width but only its two end
          // clusters are interactive; without this the gap between them
          // was a dead band across the top of every thumbnail, where a
          // click did nothing instead of opening the photo.
          <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between gap-0.5 rounded-t-md bg-gradient-to-b from-black/55 to-transparent px-0.5 py-0.5">
            <div className="pointer-events-auto flex items-center">
              <IconButton
                label={t("photoMoveUp")}
                disabled={index === 0 || reordering}
                onClick={() => onMove(-1)}
              >
                ‹
              </IconButton>
              <IconButton
                label={t("photoMoveDown")}
                disabled={index === total - 1 || reordering}
                onClick={() => onMove(1)}
              >
                ›
              </IconButton>
            </div>
            <div className="pointer-events-auto flex items-center">
              <IconButton label={t("editPhotoTitle")} onClick={onEdit}>
                <PencilIcon className="h-3 w-3" />
              </IconButton>
              <IconButton label={t("deletePhotoTitle")} onClick={() => setConfirming(true)}>
                <TrashIcon className="h-3 w-3" />
              </IconButton>
            </div>
          </div>
        )
      ) : null}
    </li>
  );
}

function IconButton({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      className="inline-flex h-5 w-5 items-center justify-center rounded text-xs leading-none text-white/90 hover:bg-white/20 hover:text-white focus:outline-none focus:ring-1 focus:ring-white/60 disabled:opacity-30 disabled:hover:bg-transparent"
    >
      {children}
    </button>
  );
}

function PhotoCaptionForm({
  treeId,
  photo,
  onCancel,
  onSaved,
  onConflict,
}: {
  treeId: string;
  photo: DrawerPhoto;
  onCancel: () => void;
  onSaved: (row: PersonPhotoRow) => void;
  onConflict: () => void;
}) {
  const t = useT();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<PersonPhotoEdits>({
    caption: photo.caption ?? "",
    dateTaken: photo.dateTaken ?? "",
  });

  // The form is keyed by photo id at the callsite in spirit only — the
  // section renders one at a time, so re-point the fields when the user
  // clicks the pencil on a different tile without closing this first.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setForm({ caption: photo.caption ?? "", dateTaken: photo.dateTaken ?? "" });
    setError(null);
  }, [photo.id, photo.caption, photo.dateTaken]);

  function save() {
    setError(null);
    startTransition(async () => {
      const result = await updatePersonPhoto(
        treeId,
        photo.id,
        photo.updatedAt ?? "",
        form
      );
      if (result.ok) {
        onSaved(result.photo);
      } else if (result.error === "conflict" || result.error === "not_found") {
        // Both mean the local copy is stale; refetching is the fix.
        setError(result.message);
        onConflict();
      } else {
        setError(result.message);
      }
    });
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      className="space-y-3 rounded-md border border-neutral-200 bg-neutral-50 p-3 text-xs"
    >
      <Field label={t("photoCaptionLabel")}>
        <input
          value={form.caption}
          onChange={(e) => setForm({ ...form, caption: e.target.value })}
          placeholder={t("photoCaptionPlaceholder")}
          maxLength={500}
          className={inputCls}
        />
      </Field>
      {/* Free text, not a date picker: "summer 1952" and "before the war"
          are the honest answers for most inherited photographs. */}
      <Field label={t("photoDateTakenLabel")}>
        <input
          value={form.dateTaken}
          onChange={(e) => setForm({ ...form, dateTaken: e.target.value })}
          placeholder={t("photoDateTakenPlaceholder")}
          maxLength={100}
          className={inputCls}
        />
      </Field>

      {error ? <FormError>{error}</FormError> : null}

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button type="submit" disabled={pending} className={btnPrimaryCls}>
          {pending ? <Spinner size="xs" tone="white" label={t("saving")} /> : null}
          {pending ? t("saving") : t("save")}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={pending}
          className={btnSecondaryCls}
        >
          {t("cancel")}
        </button>
      </div>
    </form>
  );
}

function Lightbox({
  photos,
  index,
  showColor,
  onToggleColor,
  onIndex,
  onClose,
}: {
  photos: DrawerPhoto[];
  index: number;
  showColor: boolean;
  onToggleColor: () => void;
  onIndex: (i: number) => void;
  onClose: () => void;
}) {
  const t = useT();
  const p = photos[index];
  const overlayRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  // Touch swipe → prev/next. Hand-rolled: press origin on pointerdown,
  // ≥48px mostly-horizontal delta on pointerup pages; swipedRef then
  // suppresses the click that same gesture synthesizes, which would
  // otherwise read as a backdrop tap and close the lightbox.
  const swipeRef = useRef<{ x: number; y: number; id: number } | null>(null);
  const swipedRef = useRef(false);

  // Move focus in on open and put it back on close. Without this, Tab
  // walked straight out of the dialog and into the drawer behind an
  // opaque backdrop — an invisible focus ring on controls the user
  // can't see, where Enter closes the whole panel.
  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    return () => previouslyFocused?.focus?.();
  }, []);

  // The drawer body is a scroll container and the overlay is one of its
  // descendants in the React tree, so wheel and touch scrolling over the
  // backdrop used to scroll the panel behind the photo — invisible while
  // open, and the drawer was somewhere else entirely once it closed.
  // The portal takes the overlay out of that container; this locks the
  // page behind it.
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  // Keep Tab inside the dialog. Small enough to do by hand: the focus
  // order is exactly the buttons this component renders.
  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key !== "Tab") return;
    const focusables = overlayRef.current?.querySelectorAll<HTMLElement>(
      "button:not([disabled])"
    );
    if (!focusables || focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  return createPortal(
    // Fixed to the viewport, above the drawer: a photo shown inside a
    // 360px panel is barely bigger than its own thumbnail.
    <div
      ref={overlayRef}
      className="fixed inset-0 z-[200] flex flex-col items-center justify-center overscroll-contain bg-black/85 p-4"
      onClick={() => {
        const swiped = swipedRef.current;
        swipedRef.current = false;
        if (!swiped) onClose();
      }}
      onPointerDown={(e) => {
        if (e.pointerType !== "touch") return;
        swipeRef.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
        swipedRef.current = false;
      }}
      onPointerUp={(e) => {
        const s = swipeRef.current;
        swipeRef.current = null;
        if (!s || e.pointerType !== "touch" || e.pointerId !== s.id) return;
        const dx = e.clientX - s.x;
        const dy = e.clientY - s.y;
        if (Math.abs(dx) < 48 || Math.abs(dx) <= Math.abs(dy)) return;
        swipedRef.current = true;
        if (dx < 0) onIndex(Math.min(photos.length - 1, index + 1));
        else onIndex(Math.max(0, index - 1));
      }}
      onKeyDown={onKeyDown}
      role="dialog"
      aria-modal="true"
      aria-label={p.caption ?? t("photoOpen")}
    >
      {/* 44px on touch, and clear of the notch/status bar. */}
      <button
        ref={closeRef}
        type="button"
        onClick={onClose}
        title={t("photoClose")}
        aria-label={t("photoClose")}
        className="absolute right-3 top-[max(0.75rem,env(safe-area-inset-top))] inline-flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-lg text-white hover:bg-white/25 focus:outline-none focus:ring-2 focus:ring-white/60 md:h-9 md:w-9"
      >
        ×
      </button>

      {/* The wrapper shrinks to the rendered box of the original, which
          is what lets the colour layer sit exactly on top of it — the two
          files have identical dimensions, so inset-0 + object-contain
          lines them up to the pixel at any viewport size.
          The backdrop closes on click; the image itself must not, or
          every attempt to look closely dismisses what you're looking at. */}
      <div className="relative" onClick={(e) => e.stopPropagation()}>
        <PhotoVariants
          photo={p}
          showColor={showColor}
          alt={p.caption ?? ""}
          className="block max-h-[80dvh] max-w-full rounded object-contain"
        />
      </div>

      {p.colorPath ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleColor();
          }}
          aria-pressed={showColor}
          className="absolute left-3 top-[max(0.75rem,env(safe-area-inset-top))] inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-[11px] text-white transition-colors hover:bg-white/25 focus:outline-none focus:ring-2 focus:ring-white/60"
        >
          {showColor ? t("photoOriginal") : t("photoInColor")}
          {showColor ? (
            <span className="rounded bg-white/15 px-1 py-px text-[9px] uppercase tracking-wide">
              {t("photoAiColorBadge")}
            </span>
          ) : null}
        </button>
      ) : null}

      {p.caption || p.dateTaken ? (
        <div
          onClick={(e) => e.stopPropagation()}
          className="mt-3 max-w-full text-center text-xs text-white/90"
        >
          {p.caption ? <div className="break-words">{p.caption}</div> : null}
          {p.dateTaken ? <div className="text-white/60">{p.dateTaken}</div> : null}
        </div>
      ) : null}

      {photos.length > 1 ? (
        <div
          onClick={(e) => e.stopPropagation()}
          className="mt-3 flex items-center gap-4 pb-safe text-white"
        >
          <button
            type="button"
            onClick={() => onIndex(Math.max(0, index - 1))}
            disabled={index === 0}
            title={t("photoPrevious")}
            aria-label={t("photoPrevious")}
            className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-lg hover:bg-white/25 focus:outline-none focus:ring-2 focus:ring-white/60 disabled:opacity-25 disabled:hover:bg-white/10"
          >
            ‹
          </button>
          <span className="text-[11px] tabular-nums text-white/70">
            {index + 1} / {photos.length}
          </span>
          <button
            type="button"
            onClick={() => onIndex(Math.min(photos.length - 1, index + 1))}
            disabled={index === photos.length - 1}
            title={t("photoNext")}
            aria-label={t("photoNext")}
            className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-lg hover:bg-white/25 focus:outline-none focus:ring-2 focus:ring-white/60 disabled:opacity-25 disabled:hover:bg-white/10"
          >
            ›
          </button>
        </div>
      ) : null}
    </div>,
    document.body
  );
}
