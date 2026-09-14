import { z } from "zod";

export const SOURCE_MAX_BYTES = 10 * 1024 * 1024;
export const sourceMimeExtensions = {
  "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp",
} as const;
export const SourceAttachmentSchema = z.object({
  treeId: z.string().uuid(), personId: z.string().uuid(), operationId: z.string().uuid(),
  title: z.string().trim().min(1).max(300),
  citation: z.string().trim().min(1).max(2000),
  locator: z.string().trim().min(1).max(500),
  assessment: z.enum(["original", "research", "family", "uncertain"]),
  explanation: z.string().trim().min(1).max(1500),
  url: z.string().trim().max(2048).default(""),
  scanId: z.string().uuid().nullable(),
}).refine(v => v.scanId || /^https?:\/\/[^\s<>]+$/.test(v.url), {
  message: "Add a document or an HTTP(S) source link.", path: ["url"],
});
export type SourceAttachmentInput = z.infer<typeof SourceAttachmentSchema>;

/** A per-person PDF locator overrides the source's default opening page. */
export function sourceCitationUrl(value: string | null, locator: string): string | null {
  if (!value || !/^https?:\/\/[^\s<>]+$/.test(value)) return null;
  try {
    const url = new URL(value);
    const page = locator.match(/(?:^|[\s:])(?:pp?\.?|pagina(?:'s)?|pages?)\s*(\d+)/i)?.[1];
    if (page && Number(page)>0 && /\.pdf$/i.test(url.pathname)) url.hash = `page=${page}`;
    return url.toString();
  } catch { return null; }
}

export function matchesSourceSignature(bytes: Uint8Array, mime: string): boolean {
  const ascii = (offset: number, count: number) => String.fromCharCode(...bytes.slice(offset, offset + count));
  if (mime === "application/pdf") return ascii(0, 5) === "%PDF-";
  if (mime === "image/png") return [137,80,78,71,13,10,26,10].every((v,i) => bytes[i]===v);
  if (mime === "image/jpeg") return bytes[0]===255 && bytes[1]===216 && bytes[2]===255;
  return mime === "image/webp" && ascii(0,4)==="RIFF" && ascii(8,4)==="WEBP";
}
