import { NextResponse, type NextRequest } from "next/server";
import { serviceSupabase } from "@/lib/supabase/service";
import { verifyUnsubToken } from "@/lib/digest/unsub-token";
import { translate, type Locale, type TranslationKey } from "@/lib/i18n/translations";
import logger from "@/lib/logger";

// The footer link, and the target of the List-Unsubscribe header.
//
// No session: the reader is in their inbox, not in the app. The HMAC in
// the query string is the whole authorisation story — see
// lib/digest/unsub-token.ts for why that is enough here and would not be
// for anything that reads data.
//
// GET confirms, POST acts. That split is not ceremony:
//   * Outlook Safe Links, Proofpoint and friends fetch every URL in an
//     inbound message. A GET that unsubscribed would mean a scanner
//     silently opting people out of mail they never saw.
//   * RFC 8058 one-click unsubscribe POSTs to this same URI with a
//     `List-Unsubscribe=One-Click` body. Advertising the header without
//     answering POST breaks Gmail's and Yahoo's built-in button — worse
//     than not advertising it at all.
//
// Service-role write: profiles_self_update (0026) needs an auth.uid(),
// which a click from Gmail does not have. The token has already proved
// which single row may be touched, and the update is pinned to it.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function page(
  locale: Locale,
  titleKey: TranslationKey,
  bodyKey: TranslationKey,
  status: number,
  form?: { action: string; label: string }
): NextResponse {
  const title = translate(locale, titleKey);
  const body = translate(locale, bodyKey);
  const button = form
    ? `<form method="post" action="${escapeHtml(form.action)}" style="margin:20px 0 0">
<button type="submit" style="border:0;border-radius:6px;background:#0F172A;color:#fff;font-size:14px;font-weight:600;padding:10px 18px;cursor:pointer">${escapeHtml(form.label)}</button>
</form>`
    : "";
  const html = `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)}</title>
</head>
<body style="margin:0;background:#F4F4F5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#0F172A">
<div style="max-width:520px;margin:64px auto;padding:32px;background:#fff;border:1px solid #E2E8F0;border-radius:12px">
<h1 style="margin:0 0 12px;font-size:20px">${escapeHtml(title)}</h1>
<p style="margin:0;font-size:14px;line-height:1.6;color:#334155">${escapeHtml(body)}</p>
${button}
</div>
</body>
</html>`;
  return new NextResponse(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      // Mail clients and link scanners both like to cache. Neither
      // should be able to serve a stale answer to the next reader.
      "Cache-Control": "no-store",
    },
  });
}

/** @returns the verified user id, or null when the link doesn't check out. */
function verified(req: NextRequest): string | null {
  const userId = req.nextUrl.searchParams.get("u") ?? "";
  const token = req.nextUrl.searchParams.get("t") ?? "";
  if (!UUID_RE.test(userId) || !verifyUnsubToken(userId, token)) return null;
  return userId;
}

async function localeFor(
  svc: ReturnType<typeof serviceSupabase>,
  userId: string
): Promise<Locale> {
  const { data } = await svc
    .from("profiles")
    .select("locale")
    .eq("id", userId)
    .maybeSingle();
  return (data as { locale?: string } | null)?.locale === "en" ? "en" : "nl";
}

export async function GET(req: NextRequest) {
  const userId = verified(req);
  if (!userId) {
    return page("nl", "digestUnsubInvalidTitle", "digestUnsubInvalidBody", 400);
  }

  try {
    const locale = await localeFor(serviceSupabase(), userId);
    return page(locale, "digestUnsubConfirmTitle", "digestUnsubConfirmBody", 200, {
      // Same URL, including the token — the POST re-verifies rather than
      // trusting that a GET happened first.
      action: `${req.nextUrl.pathname}${req.nextUrl.search}`,
      label: translate(locale, "digestUnsubConfirmButton"),
    });
  } catch (err) {
    logger.error({ err }, "digest unsubscribe: confirmation page failed");
    return page("nl", "digestUnsubInvalidTitle", "digestUnsubInvalidBody", 500);
  }
}

export async function POST(req: NextRequest) {
  const userId = verified(req);
  if (!userId) {
    return page("nl", "digestUnsubInvalidTitle", "digestUnsubInvalidBody", 400);
  }

  try {
    const svc = serviceSupabase();
    // Read the locale first so the confirmation lands in the language
    // the email itself was written in.
    const locale = await localeFor(svc, userId);

    const { error } = await svc
      .from("profiles")
      .update({ digest_opt_out: true })
      .eq("id", userId);
    if (error) throw new Error(error.message);

    return page(locale, "digestUnsubTitle", "digestUnsubBody", 200);
  } catch (err) {
    logger.error({ err }, "digest unsubscribe failed");
    return page("nl", "digestUnsubInvalidTitle", "digestUnsubInvalidBody", 500);
  }
}
