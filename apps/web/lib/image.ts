// Client-side image shrinker for uploads. The server caps at 5MB, but
// profile pictures render at ~96px max — shipping raw phone photos
// (often 3-5MB) was the dominant cost of the upload round-trip.
// Resizing to 512px and re-encoding as WebP typically drops the
// payload to 50-300KB (10-50× smaller on the wire).
//
// Gallery photos pass a larger maxEdge: they are opened full-screen in
// the lightbox, where 512px is visibly soft. 1600px still cuts a phone
// photo by roughly an order of magnitude.
//
// Uses OffscreenCanvas when available (faster, stays off the main
// thread in supporting browsers) and falls back to a regular canvas.
// Any failure here is swallowed by the caller, which falls back to
// uploading the original file.

const MAX_EDGE = 512;
const OUTPUT_TYPE = "image/webp";
const OUTPUT_QUALITY = 0.82;

export async function compressImageForUpload(
  file: File,
  opts?: { maxEdge?: number }
): Promise<Blob> {
  const maxEdge = opts?.maxEdge ?? MAX_EDGE;
  // Decode bytes → pixels. createImageBitmap is pretty universally
  // available; it also respects EXIF orientation on recent browsers.
  const bitmap = await createImageBitmap(file);

  try {
    const longest = Math.max(bitmap.width, bitmap.height);
    const scale = Math.min(1, maxEdge / longest);
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));

    // Prefer OffscreenCanvas when the browser supports it — fewer
    // layout/paint ticks against the main thread.
    if (typeof OffscreenCanvas !== "undefined") {
      const off = new OffscreenCanvas(w, h);
      const ctx = off.getContext("2d");
      if (!ctx) throw new Error("2d context unavailable");
      ctx.drawImage(bitmap, 0, 0, w, h);
      return await off.convertToBlob({ type: OUTPUT_TYPE, quality: OUTPUT_QUALITY });
    }

    // Fallback: regular canvas + toBlob.
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2d context unavailable");
    ctx.drawImage(bitmap, 0, 0, w, h);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error("toBlob failed"))),
        OUTPUT_TYPE,
        OUTPUT_QUALITY
      );
    });
  } finally {
    bitmap.close();
  }
}
