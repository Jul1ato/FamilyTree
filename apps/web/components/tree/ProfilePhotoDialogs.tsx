"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useT } from "@/lib/i18n/context";

const primaryButton =
  "inline-flex min-h-10 items-center justify-center rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-700 disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-neutral-500 focus:ring-offset-2";
const secondaryButton =
  "inline-flex min-h-10 items-center justify-center rounded-md border border-neutral-300 bg-white px-4 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50 focus:outline-none focus:ring-2 focus:ring-neutral-400 focus:ring-offset-2";

function useModalBehavior(onClose: () => void) {
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      closeRef.current();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus?.();
    };
  }, []);
}

function trapTab(event: React.KeyboardEvent, root: HTMLElement | null) {
  if (event.key !== "Tab" || !root) return;
  const controls = root.querySelectorAll<HTMLElement>(
    "button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex='-1'])"
  );
  if (!controls.length) return;
  const first = controls[0];
  const last = controls[controls.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

export function ProfilePhotoLightbox({
  src,
  alt,
  onClose,
}: {
  src: string;
  alt: string;
  onClose: () => void;
}) {
  const t = useT();
  const overlayRef = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  useModalBehavior(onClose);
  useEffect(() => closeButton.current?.focus(), []);

  if (typeof document === "undefined") return null;
  return createPortal(
    <div
      ref={overlayRef}
      className="fixed inset-0 z-[220] flex items-center justify-center bg-black/90 p-4 sm:p-8"
      role="dialog"
      aria-modal="true"
      aria-label={t("profilePhotoFullView")}
      onKeyDown={(event) => trapTab(event, overlayRef.current)}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <button
        ref={closeButton}
        type="button"
        onClick={onClose}
        aria-label={t("photoClose")}
        title={t("photoClose")}
        className="absolute right-3 top-[max(0.75rem,env(safe-area-inset-top))] inline-flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-2xl text-white hover:bg-white/25 focus:outline-none focus:ring-2 focus:ring-white/70"
      >
        ×
      </button>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt={alt}
        className="max-h-[calc(100dvh-4rem)] max-w-[calc(100vw-2rem)] select-none object-contain sm:max-h-[calc(100dvh-6rem)] sm:max-w-[calc(100vw-6rem)]"
        onPointerDown={(event) => event.stopPropagation()}
      />
    </div>,
    document.body
  );
}

type Point = { x: number; y: number };

function clampPoint(point: Point, imageWidth: number, imageHeight: number, size: number, zoom: number): Point {
  if (!imageWidth || !imageHeight || !size) return { x: 0, y: 0 };
  const scale = Math.max(size / imageWidth, size / imageHeight) * zoom;
  const maxX = Math.max(0, (imageWidth * scale - size) / 2);
  const maxY = Math.max(0, (imageHeight * scale - size) / 2);
  return {
    x: Math.max(-maxX, Math.min(maxX, point.x)),
    y: Math.max(-maxY, Math.min(maxY, point.y)),
  };
}

async function renderCrop(
  file: File,
  imageWidth: number,
  imageHeight: number,
  viewportSize: number,
  zoom: number,
  position: Point
): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  try {
    const { x: sourceX, y: sourceY, size: sourceSize } = cropSourceRect(
      imageWidth,
      imageHeight,
      viewportSize,
      zoom,
      position
    );
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 512;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("2d context unavailable");
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, sourceX, sourceY, sourceSize, sourceSize, 0, 0, 512, 512);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("Could not create crop"))),
        "image/webp",
        0.86
      );
    });
  } finally {
    bitmap.close();
  }
}

/** Source-image square represented by the crop viewport. Exported for math regression tests. */
export function cropSourceRect(
  imageWidth: number,
  imageHeight: number,
  viewportSize: number,
  zoom: number,
  position: Point
) {
  const scale = Math.max(viewportSize / imageWidth, viewportSize / imageHeight) * zoom;
  return {
    x: (imageWidth * scale / 2 - viewportSize / 2 - position.x) / scale,
    y: (imageHeight * scale / 2 - viewportSize / 2 - position.y) / scale,
    size: viewportSize / scale,
  };
}

export function ProfilePhotoCropDialog({
  file,
  onCancel,
  onCrop,
}: {
  file: File;
  onCancel: () => void;
  onCrop: (blob: Blob) => void;
}) {
  const t = useT();
  const viewportRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ pointerId: number; x: number; y: number; origin: Point } | null>(null);
  const [viewportSize, setViewportSize] = useState(0);
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 });
  const [zoom, setZoom] = useState(1);
  const [position, setPosition] = useState<Point>({ x: 0, y: 0 });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const source = useMemo(() => URL.createObjectURL(file), [file]);
  useModalBehavior(onCancel);

  useEffect(() => () => URL.revokeObjectURL(source), [source]);
  useEffect(() => panelRef.current?.focus(), []);
  useEffect(() => {
    const node = viewportRef.current;
    if (!node) return;
    const update = () => setViewportSize(node.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const scale = dimensions.width && viewportSize
    ? Math.max(viewportSize / dimensions.width, viewportSize / dimensions.height) * zoom
    : 1;
  const shownPosition = clampPoint(position, dimensions.width, dimensions.height, viewportSize, zoom);

  function updateZoom(nextZoom: number) {
    setZoom(nextZoom);
    setPosition((current) => clampPoint(current, dimensions.width, dimensions.height, viewportSize, nextZoom));
  }

  async function confirm() {
    if (!viewportSize || !dimensions.width || saving) return;
    setSaving(true);
    setError(false);
    try {
      const blob = await renderCrop(
        file,
        dimensions.width,
        dimensions.height,
        viewportSize,
        zoom,
        shownPosition
      );
      onCrop(blob);
    } catch {
      setError(true);
      setSaving(false);
    }
  }

  if (typeof document === "undefined") return null;
  return createPortal(
    <div
      className="fixed inset-0 z-[220] flex items-end justify-center bg-neutral-950/70 sm:items-center sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="profile-photo-crop-title"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget && !saving) onCancel();
      }}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        onKeyDown={(event) => trapTab(event, panelRef.current)}
        className="w-full max-w-lg rounded-t-2xl bg-white p-4 shadow-2xl outline-none sm:rounded-2xl sm:p-5"
      >
        <div className="mb-4 flex items-start justify-between gap-4">
          <div>
            <h2 id="profile-photo-crop-title" className="text-base font-semibold text-neutral-900">
              {t("cropPhotoTitle")}
            </h2>
            <p className="mt-1 text-sm text-neutral-500">{t("cropPhotoHelp")}</p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={saving}
            aria-label={t("cancel")}
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-xl text-neutral-500 hover:bg-neutral-100"
          >
            ×
          </button>
        </div>

        <div
          ref={viewportRef}
          className="relative mx-auto aspect-square w-full max-w-[420px] cursor-grab touch-none overflow-hidden rounded-xl bg-neutral-900 active:cursor-grabbing"
          onPointerDown={(event) => {
            if (!dimensions.width) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            dragRef.current = {
              pointerId: event.pointerId,
              x: event.clientX,
              y: event.clientY,
              origin: shownPosition,
            };
          }}
          onPointerMove={(event) => {
            const drag = dragRef.current;
            if (!drag || drag.pointerId !== event.pointerId) return;
            setPosition(clampPoint(
              { x: drag.origin.x + event.clientX - drag.x, y: drag.origin.y + event.clientY - drag.y },
              dimensions.width,
              dimensions.height,
              viewportSize,
              zoom
            ));
          }}
          onPointerUp={() => { dragRef.current = null; }}
          onPointerCancel={() => { dragRef.current = null; }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={source}
            alt=""
            draggable={false}
            onLoad={(event) => {
              setDimensions({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight });
              setPosition({ x: 0, y: 0 });
            }}
            className="pointer-events-none absolute left-1/2 top-1/2 max-w-none select-none"
            style={{
              width: dimensions.width ? dimensions.width * scale : "auto",
              height: dimensions.height ? dimensions.height * scale : "auto",
              transform: `translate(-50%, -50%) translate(${shownPosition.x}px, ${shownPosition.y}px)`,
            }}
          />
          <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3 opacity-40">
            <span className="border-b border-r border-white/70" /><span className="border-b border-r border-white/70" /><span className="border-b border-white/70" />
            <span className="border-b border-r border-white/70" /><span className="border-b border-r border-white/70" /><span className="border-b border-white/70" />
            <span className="border-r border-white/70" /><span className="border-r border-white/70" /><span />
          </div>
          <div className="pointer-events-none absolute inset-0 rounded-full ring-[999px] ring-black/45" />
        </div>

        <label className="mt-4 flex items-center gap-3 text-sm font-medium text-neutral-700">
          <span>{t("cropPhotoZoom")}</span>
          <input
            type="range"
            min="1"
            max="3"
            step="0.01"
            value={zoom}
            onChange={(event) => updateZoom(Number(event.target.value))}
            className="h-10 min-w-0 flex-1 accent-neutral-900"
          />
        </label>
        {error ? <p className="mt-2 text-sm text-red-700">{t("cropPhotoFailed")}</p> : null}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onCancel} disabled={saving} className={secondaryButton}>
            {t("cancel")}
          </button>
          <button type="button" onClick={confirm} disabled={saving || !dimensions.width} className={primaryButton}>
            {saving ? t("processingPhoto") : t("usePhoto")}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
