import { APP_NAMES, isLocale, resolveLocale } from "@/lib/i18n/locales";
import { NextResponse } from "next/server";
import { Webhook } from "standardwebhooks";
import { render } from "@react-email/render";
import { Resend } from "resend";
import AuthEmail from "@/emails/AuthEmail";
import { emailCopy, type AuthEmailAction } from "@/emails/copy";
import { serviceSupabase } from "@/lib/supabase/service";
import { sanitizeAuthRedirectTo } from "@/lib/auth/email-redirect";
import type { Locale } from "@/lib/i18n/translations";

export const runtime = "nodejs";

// Payload Supabase POSTs to a Send-Email Auth Hook.
// https://supabase.com/docs/guides/auth/auth-hooks/send-email-hook
type SendEmailPayload = {
  user: {
    id: string;
    email: string;
    user_metadata?: Record<string, unknown> | null;
  };
  email_data: {
    token: string;
    token_hash: string;
    redirect_to: string;
    email_action_type: AuthEmailAction;
    site_url: string;
    token_new?: string;
    token_hash_new?: string;
    // Supabase calls this just "new_email" inside the email_data for change flows
    new_email?: string;
  };
};

const APP_NAME = APP_NAMES;

/**
 * Build the link the user clicks in the auth email.
 *
 * Do NOT use `email_data.site_url + /auth/v1/verify` — `site_url` is the
 * dashboard Site URL (app.stamboom.xyz), not the Supabase API host. That
 * produced links like `https://app.stamboom.xyz/auth/v1/verify?…` which
 * never run Supabase verify, so /auth/callback got no code/token_hash
 * ("verification link is missing its token").
 *
 * Link straight to our /auth/callback with token_hash + type; the route
 * already calls verifyOtp. Official hook docs use
 * `https://PROJECT.supabase.co/auth/v1/verify` — either works; the app
 * callback is simpler and keeps next=/invite/… intact.
 */
function buildActionUrl(p: SendEmailPayload): string {
  const { email_data } = p;
  const redirectTo = sanitizeAuthRedirectTo(
    email_data.redirect_to,
    email_data.email_action_type
  );

  let callback: URL;
  try {
    callback = new URL(redirectTo);
  } catch {
    callback = new URL("/auth/callback", "https://app.stamboom.xyz");
  }

  if (callback.pathname !== "/auth/callback") {
    callback.pathname = "/auth/callback";
  }

  callback.searchParams.set("token_hash", email_data.token_hash);
  callback.searchParams.set("type", email_data.email_action_type);
  // Keep existing `next` from sanitizeAuthRedirectTo / signUp redirectTo.
  if (!callback.searchParams.get("next")) {
    if (email_data.email_action_type === "recovery") {
      callback.searchParams.set("next", "/auth/reset");
    } else {
      callback.searchParams.set("next", "/trees");
    }
  }

  return callback.toString();
}

async function localeForUser(userId: string, signupLocale?: unknown): Promise<Locale> {
  // Signup can fire before the profile exists; use validated metadata for that first email.
  if (isLocale(signupLocale)) return signupLocale;
  // Read with service role so RLS doesn't block us (the webhook runs
  // anonymously). Falls back to "nl" on any error.
  try {
    const sv = serviceSupabase();
    const { data } = await sv
      .from("profiles")
      .select("locale")
      .eq("id", userId)
      .maybeSingle();
    const v = data?.locale;
    return resolveLocale(v);
  } catch {
    /* fall through */
  }
  return "nl";
}

export async function POST(req: Request) {
  const secret = process.env.AUTH_HOOK_SECRET;
  const resendKey = process.env.RESEND_API_KEY;
  const fromAddress =
    process.env.AUTH_EMAIL_FROM ?? "Stamboom <noreply@stamboom.xyz>";

  if (!secret || !resendKey) {
    return NextResponse.json(
      { error: "send-email hook not configured (AUTH_HOOK_SECRET / RESEND_API_KEY missing)" },
      { status: 500 }
    );
  }

  // 1) Verify the webhook signature so only Supabase can trigger sends.
  const raw = await req.text();
  let payload: SendEmailPayload;
  try {
    // Supabase ships the secret prefixed with "v1,whsec_…"; strip the
    // version tag because the standardwebhooks SDK expects the base64
    // secret alone.
    const cleanSecret = secret.replace(/^v1,whsec_/, "").replace(/^whsec_/, "");
    const wh = new Webhook(cleanSecret);
    payload = wh.verify(raw, {
      "webhook-id": req.headers.get("webhook-id") ?? "",
      "webhook-timestamp": req.headers.get("webhook-timestamp") ?? "",
      "webhook-signature": req.headers.get("webhook-signature") ?? "",
    }) as SendEmailPayload;
  } catch (err) {
    console.error("[send-email] signature verification failed", err);
    return NextResponse.json({ error: "bad signature" }, { status: 401 });
  }

  // 2) Resolve the user's preferred locale.
  const locale = await localeForUser(
    payload.user.id,
    payload.email_data.email_action_type === "signup" ? payload.user.user_metadata?.locale : undefined,
  );

  // 3) Build copy + URL for this action.
  const ctaUrl = buildActionUrl(payload);
  const copy = emailCopy(payload.email_data.email_action_type, locale, {
    email: payload.user.email,
    newEmail: payload.email_data.new_email,
    token: payload.email_data.token,
  });

  // 4) Render the email.
  const html = await render(
    <AuthEmail
      headline={copy.headline}
      preheader={copy.preheader}
      body={copy.body}
      cta={copy.cta}
      ctaUrl={copy.cta ? ctaUrl : undefined}
      token={payload.email_data.email_action_type === "reauthentication"
        ? payload.email_data.token
        : undefined}
      footer={copy.footer}
      appName={APP_NAME[locale]}
      lang={locale}
    />
  );
  const text = await render(
    <AuthEmail
      headline={copy.headline}
      preheader={copy.preheader}
      body={copy.body}
      cta={copy.cta}
      ctaUrl={copy.cta ? ctaUrl : undefined}
      token={payload.email_data.email_action_type === "reauthentication"
        ? payload.email_data.token
        : undefined}
      footer={copy.footer}
      appName={APP_NAME[locale]}
      lang={locale}
    />,
    { plainText: true }
  );

  // 5) Send via Resend.
  const resend = new Resend(resendKey);
  const { error } = await resend.emails.send({
    from: fromAddress,
    to: payload.user.email,
    subject: copy.subject,
    html,
    text,
  });
  if (error) {
    console.error("[send-email] resend failed", error);
    return NextResponse.json({ error: error.message }, { status: 502 });
  }

  return NextResponse.json({ ok: true });
}
