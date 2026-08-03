import "server-only";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

// Application-layer encryption for medical document attachments.
//
// Everything else in this app leans on Supabase for confidentiality: RLS
// for rows, private buckets for files. That is the right level for photos
// and genealogy. It is not enough for a diagnosis PDF, where a leaked
// bucket listing, a stray service-role key, a support engineer with
// dashboard access, or a database backup restored to the wrong place all
// end in the same place — someone reading a child's medical records.
//
// So the bucket never sees plaintext. Documents are sealed here with
// AES-256-GCM before upload and opened here on the way back out through
// /api/medical-docs/[docId]. The key lives only in the runtime
// environment; it is not in the database, not in the bucket, and not in
// any client bundle.
//
// Blob layout, one buffer:
//
//   [ iv: 12 bytes ][ ciphertext: n bytes ][ auth tag: 16 bytes ]
//
// 12-byte IV because that is GCM's native size (anything else forces an
// internal GHASH derivation), random per blob, never reused. The tag is
// appended rather than stored in a column so a row and its object can
// never drift apart.

const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;

/** Smallest possible sealed blob: iv + empty ciphertext + tag. */
export const MIN_BLOB_BYTES = IV_BYTES + TAG_BYTES;

/** Which key new uploads are sealed with. Stamped into medical_documents.key_version. */
export const CURRENT_KEY_VERSION = 1;

/** Plaintext cap. Vercel's serverless request body limit is 4.5 MB. */
export const MAX_DOCUMENT_BYTES = 4 * 1024 * 1024;

export const ALLOWED_DOCUMENT_MIME_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export type AllowedDocumentMimeType =
  (typeof ALLOWED_DOCUMENT_MIME_TYPES)[number];

export function isAllowedDocumentMimeType(
  value: string
): value is AllowedDocumentMimeType {
  return (ALLOWED_DOCUMENT_MIME_TYPES as readonly string[]).includes(value);
}

/**
 * Read the encryption key for a given key version.
 *
 * Deliberately reads process.env at CALL time and throws on anything
 * unusable. Both halves matter:
 *
 * - Call time, not module scope: `next build` imports every route module
 *   to collect page data, and the build machine has no reason to hold a
 *   medical key. A module-scope read would turn a missing key into a
 *   failed deployment. Worse, the deploy pipeline runs `vercel pull` +
 *   `vercel build` + `deploy --prebuilt`, and Vercel hands "sensitive"
 *   variables back to `pull` as the literal string "[SENSITIVE]" — so a
 *   build-time read would bake in garbage while the runtime value is
 *   fine.
 *
 * - Throws rather than degrading: lib/ratelimit.ts does the opposite —
 *   eager read, warn, fail OPEN — because a missing rate limiter should
 *   not take the app down. A missing decryption key is not a safety net;
 *   silently continuing would mean writing plaintext into the bucket or
 *   handing out unopenable blobs. Fail closed, loudly.
 */
export function getMedicalDocsKey(version: number): Buffer {
  if (version !== CURRENT_KEY_VERSION) {
    // Rotation story: add MEDICAL_DOCS_ENCRYPTION_KEY_V2, branch here,
    // re-encrypt existing blobs, then bump CURRENT_KEY_VERSION. Until
    // that happens an unknown version means a corrupt or hand-edited
    // row, and guessing is worse than failing.
    throw new Error(`Unknown medical document key version: ${version}`);
  }

  const raw = process.env.MEDICAL_DOCS_ENCRYPTION_KEY;
  if (!raw) {
    throw new Error(
      "MEDICAL_DOCS_ENCRYPTION_KEY is not set — medical document storage is unavailable."
    );
  }
  if (raw === "[SENSITIVE]") {
    throw new Error(
      'MEDICAL_DOCS_ENCRYPTION_KEY reads as "[SENSITIVE]" — this is a build-time value from `vercel pull`, not the runtime secret.'
    );
  }

  // Buffer.from(_, "base64") never throws — it drops characters it doesn't
  // recognise and returns a short buffer. So the shape is checked first,
  // then the decoded length; a typo'd key must not silently become a
  // different, shorter, still-32-byte-after-padding key.
  const encoded = raw.trim();
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
    throw new Error(
      "MEDICAL_DOCS_ENCRYPTION_KEY is not valid base64. Generate one with: openssl rand -base64 32"
    );
  }
  const key = Buffer.from(encoded, "base64");
  if (key.length !== KEY_BYTES) {
    throw new Error(
      `MEDICAL_DOCS_ENCRYPTION_KEY must decode to ${KEY_BYTES} bytes (got ${key.length}). Generate one with: openssl rand -base64 32`
    );
  }
  return key;
}

/**
 * Seal a document.
 *
 * `aad` is the row's storage_path. It is not secret — it binds the
 * ciphertext to the object it lives at, so swapping two blobs inside the
 * bucket produces an authentication failure instead of one person's
 * document served under another person's row. The database CHECK that
 * pins storage_path to {tree_id}/{person_id}/ is what makes that binding
 * meaningful; the AAD alone would happily follow a rewritten row.
 */
export function encryptMedicalDoc(
  key: Buffer,
  plaintext: Buffer,
  aad: string
): Buffer {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([iv, ciphertext, cipher.getAuthTag()]);
}

/**
 * Open a sealed document. Throws if the blob was truncated, tampered
 * with, sealed under a different key, or moved to a different path.
 */
export function decryptMedicalDoc(
  key: Buffer,
  blob: Buffer,
  aad: string
): Buffer {
  if (blob.length < MIN_BLOB_BYTES) {
    throw new Error("Medical document blob is too short to be valid.");
  }
  const iv = blob.subarray(0, IV_BYTES);
  const tag = blob.subarray(blob.length - TAG_BYTES);
  const ciphertext = blob.subarray(IV_BYTES, blob.length - TAG_BYTES);

  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAAD(Buffer.from(aad, "utf8"));
  decipher.setAuthTag(tag);
  // final() is what verifies the tag — update() alone would happily
  // return forged plaintext.
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

// Characters that must never survive into medical_documents.file_name.
// Built from a string rather than written as a regex literal so the
// control-character range is legible instead of being invisible bytes in
// the source: U+0000–U+001F, U+007F, "/" and "\".
const UNSAFE_STORED_NAME_CHARS = new RegExp(
  "[\\u0000-\\u001f\\u007f/\\\\]",
  "g"
);

/**
 * Reduce an uploaded file's own name to something storable.
 *
 * Slashes would violate the DB CHECK (and read like a path), control
 * characters would eventually be echoed into a response header, and an
 * over-long name would simply be rejected. Unicode is otherwise left
 * alone — "diagnose-jülian.pdf" should still say that in the UI.
 */
export function sanitizeStoredFileName(raw: string): string {
  const cleaned = raw.replace(UNSAFE_STORED_NAME_CHARS, "_").trim().slice(0, 200);
  return cleaned.length > 0 ? cleaned : "document";
}

/**
 * Build the two filename forms Content-Disposition needs.
 *
 * The header is served on a route that is exempt from the app's CSP, so
 * an unescaped file name here is a header-injection primitive. The ascii
 * form is aggressively reduced to a safe alphabet; the RFC 5987 form
 * carries the real name for browsers that understand it, percent-encoded
 * (which removes CR, LF and quotes on its own).
 */
export function sanitizeDispositionFilename(name: string): {
  ascii: string;
  utf8Star: string;
} {
  const trimmed = name.trim().slice(0, 100);
  const ascii = trimmed.replace(/[^A-Za-z0-9._-]/g, "_").replace(/^\.+/, "_");
  return {
    ascii: ascii.length > 0 ? ascii : "document",
    utf8Star: rfc5987Encode(trimmed.length > 0 ? trimmed : "document"),
  };
}

/**
 * Percent-encode for an RFC 5987 ext-value.
 *
 * encodeURIComponent alone is not enough: it leaves ' ( ) ! * ~ alone,
 * and the apostrophe is the field's own delimiter. `it's.pdf` would come
 * back as `UTF-8''it's.pdf`, which a parser splitting on ' reads as
 * charset UTF-8, language "it", filename "s.pdf".
 */
function rfc5987Encode(value: string): string {
  return encodeURIComponent(value).replace(
    /['()!*~]/g,
    (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase()
  );
}
