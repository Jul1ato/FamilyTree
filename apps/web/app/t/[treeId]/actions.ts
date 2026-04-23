"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { serviceSupabase } from "@/lib/supabase/service";
import { RequestAccessSchema } from "@/lib/validation/schemas";
import { accessRequestRateLimit } from "@/lib/ratelimit";
import { sendEmail, accessRequestEmail } from "@/lib/email";
import logger from "@/lib/logger";

export type RequestAccessResult =
  | { ok: true; emailSent: boolean }
  | {
      ok: false;
      error: "auth" | "forbidden" | "already_pending" | "rate_limit" | "unknown";
      message: string;
    };

export async function requestEditAccess(
  treeId: string
): Promise<RequestAccessResult> {
  const validated = RequestAccessSchema.safeParse({ treeId });
  if (!validated.success) {
    return {
      ok: false,
      error: "forbidden",
      message: validated.error.issues[0].message,
    };
  }

  const db = await createSupabaseServerClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) {
    return { ok: false, error: "auth", message: "You must be signed in." };
  }

  const { success: rlOk } = accessRequestRateLimit.limit(user.id);
  if (!rlOk) {
    return {
      ok: false,
      error: "rate_limit",
      message: "Too many requests. Try again later.",
    };
  }

  const { error: insertErr } = await db.from("access_requests").insert({
    tree_id: treeId,
    requester_id: user.id,
    status: "pending",
  });

  if (insertErr) {
    if (insertErr.code === "23505") {
      return {
        ok: false,
        error: "already_pending",
        message: "You already have a pending request for this tree.",
      };
    }
    if (insertErr.code === "42501") {
      return {
        ok: false,
        error: "forbidden",
        message: "Only viewers can request edit access.",
      };
    }
    logger.error({ err: insertErr, treeId }, "requestEditAccess insert failed");
    return { ok: false, error: "unknown", message: insertErr.message };
  }

  // Email is a best-effort side-effect. The DB row is authoritative,
  // so any failure here is logged but doesn't fail the action.
  const emailSent = await sendOwnerNotification({
    treeId,
    requesterEmail: user.email ?? "(unknown email)",
  });

  revalidatePath(`/t/${treeId}`);
  return { ok: true, emailSent };
}

async function sendOwnerNotification(params: {
  treeId: string;
  requesterEmail: string;
}): Promise<boolean> {
  try {
    const sv = serviceSupabase();

    const { data: tree, error: treeErr } = await sv
      .from("trees")
      .select("owner_id, name")
      .eq("id", params.treeId)
      .maybeSingle();
    if (treeErr || !tree) {
      logger.warn(
        { err: treeErr, treeId: params.treeId },
        "requestEditAccess: tree lookup failed"
      );
      return false;
    }

    const { data: ownerData, error: ownerErr } =
      await sv.auth.admin.getUserById(tree.owner_id);
    if (ownerErr || !ownerData?.user?.email) {
      logger.warn(
        { err: ownerErr, treeId: params.treeId },
        "requestEditAccess: owner email lookup failed"
      );
      return false;
    }

    const ownerEmail = ownerData.user.email;
    if (ownerEmail === params.requesterEmail) {
      return false;
    }

    const h = await headers();
    const host = h.get("host") ?? "";
    const proto = h.get("x-forwarded-proto") ?? "https";
    const base = host
      ? `${proto}://${host}`
      : process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") ?? "";

    const { subject, html, text } = accessRequestEmail({
      requesterEmail: params.requesterEmail,
      treeName: tree.name,
      treeId: params.treeId,
      baseUrl: base,
    });

    const result = await sendEmail({ to: ownerEmail, subject, html, text });
    return result.sent;
  } catch (err) {
    logger.warn({ err, treeId: params.treeId }, "sendOwnerNotification threw");
    return false;
  }
}
