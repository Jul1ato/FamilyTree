import { NextResponse, type NextRequest } from "next/server";
import { gzipSync } from "node:zlib";
import { serializeGedcom } from "@familytree/gedcom";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureFreshSession } from "@/lib/supabase/ensure-session";
import { serviceSupabase } from "@/lib/supabase/service";
import { requireMfaStepUp } from "@/lib/auth/mfa-stepup";
import { exportRateLimit, limitByIp } from "@/lib/ratelimit";
import { getClientIp } from "@/lib/request-ip";
import { recordAuthEvent } from "@/lib/audit/auth-events";
import { readTreeForExport } from "@/lib/export/gedcom-read";
import { buildExportDomain } from "@/lib/export/build-export";
import { canExportTree, exportFileName } from "@/lib/export/access";
import { sanitizeDispositionFilename } from "@/lib/crypto/medical-docs";
import logger from "@/lib/logger";
import type { SupabaseClient } from "@supabase/supabase-js";

// Download a whole tree as GEDCOM 5.5.1.
//
// Order of checks, and why each one is where it is:
//
//   1. id shape      → 400 before anything touches the database.
//   2. session       → the download opens in a new tab, so a JSON 401
//                      would be a dead end; redirect to login instead.
//   3. rate limit    → an export reads the entire tree and gzips it.
//                      Don't let that be free, per user or per IP.
//   4. FRESH 2FA     → before the entitlement check, and that is not an
//                      existence oracle: the answer depends only on
//                      session state, never on the tree, so every stale
//                      session gets the same challenge whether the id
//                      exists or not.
//   5. entitlement   → uniform 404 for viewers, editors, non-members and
//                      ids that never existed.
//
// This route is deliberately NOT in middleware's AUTH_REFRESH_SKIP, so
// updateSession() runs and a session-authenticated navigation passes
// through. That is only safe because the download is a top-level
// navigation (<a target="_blank">) rather than a fetch(): a session-less
// fetch would receive the 307-to-login documented in middleware.ts and
// read it as a successful response containing HTML. If a fetch-based
// trigger is ever wanted, add this path to the skip list first.

export const dynamic = "force-dynamic";
// Stated rather than inherited: this route uses node:zlib and pino,
// neither of which exists on the edge runtime, and two sibling API routes
// opt into edge.
export const runtime = "nodejs";
export const maxDuration = 60;

function notFound(): NextResponse {
  return NextResponse.json(
    { error: "not found" },
    { status: 404, headers: { "Cache-Control": "private, no-store" } }
  );
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ treeId: string }> }
) {
  const { treeId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(treeId)) {
    return NextResponse.json({ error: "invalid tree id" }, { status: 400 });
  }

  const db = (await createSupabaseServerClient()) as unknown as SupabaseClient;
  await ensureFreshSession(db);

  const {
    data: { session },
  } = await db.auth.getSession();
  const user = session?.user ?? null;

  const selfPath = `/api/trees/${treeId}/export`;
  const redirectTo = (path: string) =>
    NextResponse.redirect(new URL(path, req.nextUrl), {
      status: 302,
      headers: { "Cache-Control": "private, no-store" },
    });

  if (!user) return redirectTo(`/login?next=${encodeURIComponent(selfPath)}`);

  const { success: rlOk } = await exportRateLimit.limit(user.id);
  const { success: ipOk } = await limitByIp(exportRateLimit, getClientIp(req.headers));
  if (!rlOk || !ipOk) {
    return NextResponse.json(
      { error: "rate_limited" },
      { status: 429, headers: { "Retry-After": "300" } }
    );
  }

  const mfa = await requireMfaStepUp(db, { fresh: true, next: selfPath });
  if (!mfa.ok) {
    // A lookup failure carries no redirect — a challenge whose result we
    // cannot evaluate would just loop — so that one 403s.
    return mfa.redirectTo
      ? redirectTo(mfa.redirectTo)
      : NextResponse.json({ error: "mfa_required" }, { status: 403 });
  }

  const access = await canExportTree(db, treeId);
  if (!access.ok) return notFound();

  let body: string;
  let fileName: string;
  let counts: { persons: number; families: number; sources: number; events: number };
  try {
    // The caller's own client for every table read: the gate above has
    // already answered, but reading under their RLS means a mistake in it
    // cannot hand out a tree the database would have refused.
    const data = await readTreeForExport(db, serviceSupabase(), treeId);
    const { domain } = buildExportDomain(data);
    const exportDate = new Date().toISOString().slice(0, 10);
    fileName = exportFileName(data.tree.name, exportDate);

    const result = serializeGedcom(domain, {
      fileName,
      submitterName: user.email ?? "Family Tree",
      // Passed in rather than read inside the serializer, which has no
      // clock on purpose — that is what keeps the output deterministic
      // and "download twice and diff" a usable check.
      exportDate: gedcomDate(exportDate),
    });
    body = result.text;
    counts = result.counts;
  } catch (err) {
    logger.error({ err, treeId }, "tree export failed");
    return NextResponse.json(
      { error: "export_failed" },
      { status: 500, headers: { "Cache-Control": "private, no-store" } }
    );
  }

  // A 13k-person tree serializes to several megabytes of highly
  // repetitive text, which is past the platform's response ceiling
  // uncompressed and about a tenth of it compressed. Browsers decompress
  // Content-Encoding transparently, so the file that lands on disk is the
  // plain .ged either way.
  const gzipped = gzipSync(Buffer.from(body, "utf8"));

  await recordAuthEvent({
    event: "tree_export",
    userId: user.id,
    treeId,
    headers: req.headers,
    metadata: { ...counts, bytes: body.length, gzippedBytes: gzipped.length },
  });

  const { ascii, utf8Star } = sanitizeDispositionFilename(fileName);

  return new NextResponse(new Uint8Array(gzipped), {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Encoding": "gzip",
      // `attachment`, not medical-docs' `inline`: this is a file to keep,
      // and rendering a whole family's data on our own origin has no
      // upside.
      "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${utf8Star}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store, max-age=0, must-revalidate",
    },
  });
}

const MONTHS = [
  "JAN", "FEB", "MAR", "APR", "MAY", "JUN",
  "JUL", "AUG", "SEP", "OCT", "NOV", "DEC",
];

/** `2026-08-04` → `4 AUG 2026`, the header's date format. */
function gedcomDate(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${Number(d)} ${MONTHS[Number(m) - 1]} ${y}`;
}
