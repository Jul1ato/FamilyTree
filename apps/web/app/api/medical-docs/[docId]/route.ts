import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureFreshSession } from "@/lib/supabase/ensure-session";
import { serviceSupabase } from "@/lib/supabase/service";
import { requireMfaStepUp } from "@/lib/auth/mfa-stepup";
import { limitByIp, medicalDocOpenRateLimit } from "@/lib/ratelimit";
import { getClientIp } from "@/lib/request-ip";
import logger from "@/lib/logger";
import {
  decryptMedicalDoc,
  getMedicalDocsKey,
  sanitizeDispositionFilename,
} from "@/lib/crypto/medical-docs";
import type { SupabaseClient } from "@supabase/supabase-js";

// The one way to read a medical document.
//
// Unlike /api/photos, this does NOT hand out a signed storage URL. A
// signed URL is a bearer token for a file: it survives in history, in a
// shared screenshot, in a proxy log, and it works for anyone who has it
// until it expires. For a diagnosis PDF that is the wrong trade, so the
// bytes are proxied — decrypted in memory, streamed once, never cached.
//
// Order of checks, and why:
//   1. session        → no session redirects to login; the file is opened
//                       in a new tab, so a JSON 401 would be a dead end.
//   2. rate limit     → decrypt is CPU work; don't let it be free.
//   3. FRESH 2FA      → BEFORE the row, and that is not an existence
//                       oracle: the answer depends only on session state
//                       (is there a factor, is the session aal2, how old
//                       is the verification), never on the document, so
//                       every request from a stale session gets the same
//                       challenge whether the id exists or not. It has to
//                       come first because migration 0051 hides medical
//                       rows from an un-elevated session at the database
//                       — checking after the row would turn "verify your
//                       key" into a dead-end 404. One call, not two: the
//                       aal and amr claims come from the same token.
//   4. the ROW        → uniform 404 for editors, viewers, non-members and
//                       nonexistent ids alike, under the caller's own RLS.
//
// The response is served under the app's CSP skip (middleware.ts) so
// Chrome's built-in PDF viewer works; that makes Content-Type the single
// most dangerous field here, hence the server-side allowlist below rather
// than echoing the column.

export const dynamic = "force-dynamic";
// Stated rather than inherited: this route decrypts with node:crypto and
// logs with pino, neither of which exists on the edge runtime. Two of the
// sibling API routes opt into edge, so the default is worth pinning here.
export const runtime = "nodejs";

const BUCKET = "medical-docs";

// Belt and braces with the DB CHECK on medical_documents.mime_type. If a
// row ever carried something else, this maps it to a download instead of
// letting the browser render it inline on our own origin.
const SERVED_CONTENT_TYPES: Record<string, string> = {
  "application/pdf": "application/pdf",
  "image/jpeg": "image/jpeg",
  "image/png": "image/png",
  "image/webp": "image/webp",
};

function notFound(): NextResponse {
  return NextResponse.json(
    { error: "not found" },
    { status: 404, headers: { "Cache-Control": "private, no-store" } }
  );
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ docId: string }> }
) {
  const { docId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(docId)) {
    return NextResponse.json({ error: "invalid document id" }, { status: 400 });
  }

  const db = await createSupabaseServerClient();
  await ensureFreshSession(db as unknown as SupabaseClient);

  const {
    data: { session },
  } = await (db as unknown as SupabaseClient).auth.getSession();
  const user = session?.user ?? null;

  const selfPath = `/api/medical-docs/${docId}`;
  const redirectTo = (path: string) =>
    NextResponse.redirect(new URL(path, req.nextUrl), {
      status: 302,
      headers: { "Cache-Control": "private, no-store" },
    });

  if (!user) {
    return redirectTo(`/login?next=${encodeURIComponent(selfPath)}`);
  }

  const { success: rlOk } = await medicalDocOpenRateLimit.limit(user.id);
  const { success: ipOk } = await limitByIp(
    medicalDocOpenRateLimit,
    getClientIp(req.headers)
  );
  if (!rlOk || !ipOk) {
    return NextResponse.json(
      { error: "rate_limited" },
      { status: 429, headers: { "Retry-After": "60" } }
    );
  }

  // Step 3 — see the header.
  const mfa = await requireMfaStepUp(db as unknown as SupabaseClient, {
    fresh: true,
    next: selfPath,
  });
  if (!mfa.ok) {
    // force=1 makes /login/mfa re-challenge even at AAL2, which is what a
    // stale verification needs. Accounts with no factor never reach this
    // branch. A lookup failure carries no redirect — a challenge whose
    // result we can't evaluate would just loop — so that one 403s.
    return mfa.redirectTo
      ? redirectTo(mfa.redirectTo)
      : NextResponse.json({ error: "mfa_required" }, { status: 403 });
  }

  // The caller's own client: medical_documents' select policy is
  // can_manage_privacy + medical_person_visible, so anyone not entitled
  // to this document reads no row and gets the same 404 they would get
  // for an id that never existed.
  const { data: row } = await (db as unknown as SupabaseClient)
    .from("medical_documents")
    .select("storage_path, mime_type, file_name, key_version")
    .eq("id", docId)
    .maybeSingle();
  if (!row) return notFound();

  const storagePath = row.storage_path as string;
  const mimeType = row.mime_type as string;
  const served = SERVED_CONTENT_TYPES[mimeType] ?? "application/octet-stream";

  // Service role for the download only. The row above is the
  // authorization and has already been checked; the bucket's own policies
  // (0049, plus the aal2 restriction from 0051) are the backstop for
  // anything that reaches storage directly rather than through here.
  const { data: blob, error: dlErr } = await serviceSupabase()
    .storage.from(BUCKET)
    .download(storagePath);
  if (dlErr || !blob) {
    logger.error({ err: dlErr, docId }, "medical document object missing");
    return notFound();
  }

  // The key read is separated from the decrypt so the two failures can be
  // told apart. Both are safe to distinguish here — this is past the row
  // check, so only a caller already entitled to the document sees either
  // — and conflating them is how "the encryption key is unset in this
  // environment" reaches an owner as "your documents don't exist", which
  // is the single most alarming way this feature can fail.
  let key: Buffer;
  try {
    key = getMedicalDocsKey(row.key_version as number);
  } catch (err) {
    logger.error({ err, docId }, "medical document key unavailable");
    return NextResponse.json(
      { error: "document_storage_unavailable" },
      { status: 503, headers: { "Cache-Control": "private, no-store" } }
    );
  }

  let plaintext: Buffer;
  try {
    plaintext = decryptMedicalDoc(
      key,
      Buffer.from(await blob.arrayBuffer()),
      storagePath
    );
  } catch (err) {
    // Tampered object, or one moved between paths. The caller gets the
    // same 404 as everyone else — the details go to the log, where they
    // are an incident, not a hint.
    logger.error({ err, docId }, "medical document failed to decrypt");
    return notFound();
  }

  const { ascii, utf8Star } = sanitizeDispositionFilename(
    row.file_name as string
  );

  return new NextResponse(new Uint8Array(plaintext), {
    status: 200,
    headers: {
      "Content-Type": served,
      "Content-Length": String(plaintext.length),
      "Content-Disposition": `inline; filename="${ascii}"; filename*=UTF-8''${utf8Star}`,
      "X-Content-Type-Options": "nosniff",
      // Never store this anywhere: not in the browser cache, not in a
      // shared proxy, not in the back-forward cache.
      "Cache-Control": "private, no-store, max-age=0, must-revalidate",
    },
  });
}
