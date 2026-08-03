import "server-only";
import logger from "@/lib/logger";

// Minimal Resend wrapper. Plain `fetch` (no SDK dep) to match the
// style of lib/ratelimit.ts. Never throws — callers treat email as
// a best-effort side-effect of whatever the main action did.
//
// When RESEND_API_KEY is missing (e.g. domain verification still
// pending) this silently no-ops so the rest of the flow still works.

const RESEND_URL = "https://api.resend.com/emails";
const DEFAULT_FROM = "Family Tree <onboarding@resend.dev>";

export type SendEmailResult =
  | { sent: true; id: string }
  | { sent: false; reason: "no_api_key" | "failed"; error?: string };

export async function sendEmail(opts: {
  to: string;
  subject: string;
  html: string;
  text: string;
  /**
   * Extra SMTP headers. Added for the weekly digest's List-Unsubscribe,
   * which the big mailbox providers now expect on anything recurring —
   * without it a digest is one "report spam" away from poisoning the
   * sending domain for the transactional mail too.
   */
  headers?: Record<string, string>;
}): Promise<SendEmailResult> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    logger.warn(
      { to: "[redacted]", subject: opts.subject },
      "sendEmail: RESEND_API_KEY not set — skipping send"
    );
    return { sent: false, reason: "no_api_key" };
  }

  const from = process.env.RESEND_FROM ?? DEFAULT_FROM;

  try {
    const res = await fetch(RESEND_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        from,
        to: [opts.to],
        subject: opts.subject,
        html: opts.html,
        text: opts.text,
        ...(opts.headers ? { headers: opts.headers } : {}),
      }),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      logger.warn(
        { status: res.status, body: body.slice(0, 500) },
        "sendEmail: Resend returned non-2xx"
      );
      return { sent: false, reason: "failed", error: `HTTP ${res.status}` };
    }

    const json = (await res.json().catch(() => ({}))) as { id?: string };
    return { sent: true, id: json.id ?? "" };
  } catch (err) {
    logger.warn({ err }, "sendEmail: fetch threw");
    return { sent: false, reason: "failed", error: String(err) };
  }
}

export function accessRequestEmail(params: {
  requesterEmail: string;
  treeName: string;
  treeId: string;
  baseUrl: string;
}): { subject: string; html: string; text: string } {
  const membersUrl = `${params.baseUrl}/t/${params.treeId}/members`;
  const subject = `${params.requesterEmail} wants to edit "${params.treeName}"`;

  const text =
    `${params.requesterEmail} has requested edit access to your family tree "${params.treeName}".\n\n` +
    `To grant access, open the Members page and change their role to Editor:\n` +
    `${membersUrl}\n\n` +
    `— Family Tree`;

  const html = `
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#111">
      <h2 style="margin:0 0 16px;font-size:18px">Edit access request</h2>
      <p style="margin:0 0 12px;line-height:1.5">
        <strong>${escapeHtml(params.requesterEmail)}</strong> has requested edit access
        to your family tree <strong>${escapeHtml(params.treeName)}</strong>.
      </p>
      <p style="margin:0 0 20px;line-height:1.5">
        To grant access, open the Members page and change their role to Editor.
      </p>
      <p style="margin:0 0 24px">
        <a href="${membersUrl}" style="display:inline-block;background:#111;color:#fff;text-decoration:none;padding:10px 16px;border-radius:6px;font-size:14px">
          Open Members page
        </a>
      </p>
      <p style="margin:0;font-size:12px;color:#666">
        If the button doesn't work, copy this link:<br>
        <span style="word-break:break-all">${membersUrl}</span>
      </p>
    </div>
  `;

  return { subject, html, text };
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
