import { NextResponse, type NextRequest } from "next/server";
import { render } from "@react-email/render";
import DigestEmail from "@/emails/DigestEmail";
import { serviceSupabase } from "@/lib/supabase/service";
import { sendEmail } from "@/lib/email";
import { buildDigest, type DigestContent } from "@/lib/digest/render";
import { unsubUrl } from "@/lib/digest/unsub-token";
import { cronSecretOk } from "@/lib/digest/cron-auth";
import { weekWindow } from "@/lib/digest/window";
import { normalizeAppOrigin } from "@/lib/app-origin";
import type { Locale } from "@/lib/i18n/translations";
import type { ChangeRow } from "@/lib/changes/types";
import logger from "@/lib/logger";

// "This week in your family tree", once a week, from GitHub Actions.
//
// Vercel cron isn't on this plan and Supabase pg_cron can't render React,
// so the scheduler is a workflow that curls this route with a shared
// secret (.github/workflows/weekly-digest.yml). rejectCrossSite passes a
// header-less server-to-server request by design (csrf.ts:12-14), which
// means the Bearer check below is the ONLY thing guarding a route that
// can email every member of every tree.
//
// Everything here is written to survive being run twice: the ledger row
// goes in before the first send, and a run that finds the row already
// there does nothing at all.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Stop sending with time to spare rather than being killed mid-loop.
 * 50 emails at the pacing below is ~30s of deliberate waiting before any
 * real work, so the ceiling is close enough to matter — and a run that
 * is terminated by the platform never gets to write its counts back.
 */
const DEADLINE_MS = 50_000;

/** Resend's free tier allows ~100/day; leave room for transactional mail. */
const MAX_EMAILS_PER_RUN = 50;
/** Gap between sends. Politeness towards the provider, not a rate limit. */
const SEND_SPACING_MS = 600;
/** Rough cost of one recipient beyond the pacing: two renders + the API call. */
const PER_SEND_ESTIMATE_MS = 400;
/** A tree with one member is a private notebook, not a family project. */
const MIN_MEMBERS = 2;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const APP_NAME: Record<Locale, string> = {
  nl: "Stamboom",
  en: "Family Tree",
};

interface Recipient {
  userId: string;
  email: string;
  locale: Locale;
  privileged: boolean;
}

interface TreeResult {
  treeId: string;
  treeName: string;
  changes: number;
  sent: number;
  skipped: number;
  reason?: string;
}

function asLocale(v: unknown): Locale {
  return v === "en" ? "en" : "nl";
}

export async function GET(req: NextRequest) {
  const expected = process.env.CRON_SECRET;
  if (!expected) {
    // Loud 500 rather than a quiet skip: a deployment that lost the
    // secret would otherwise look like a week with no changes.
    logger.error("weekly-digest: CRON_SECRET is not set");
    return NextResponse.json({ ok: false, error: "not_configured" }, { status: 500 });
  }
  if (!cronSecretOk(req.headers.get("authorization"), expected)) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }

  const dryRun = req.nextUrl.searchParams.get("dryRun") === "1";
  const onlyTree = req.nextUrl.searchParams.get("tree");
  if (onlyTree && !UUID_RE.test(onlyTree)) {
    return NextResponse.json({ ok: false, error: "bad_tree" }, { status: 400 });
  }

  // Everything a real send needs, checked BEFORE any ledger row is
  // written. Each of these used to fail deeper in: the tree got marked
  // as done, nothing was mailed, and the workflow went green. A week is
  // not recoverable once its ledger row exists, so a misconfiguration
  // has to be a loud 500 up here instead.
  const missing = [
    !process.env.DIGEST_UNSUB_SECRET ? "DIGEST_UNSUB_SECRET" : null,
    // Only for a real run — a dry run renders and sends nothing.
    !dryRun && !process.env.RESEND_API_KEY ? "RESEND_API_KEY" : null,
    !dryRun && !process.env.NEXT_PUBLIC_SITE_URL ? "NEXT_PUBLIC_SITE_URL" : null,
  ].filter((v): v is string => v !== null);
  if (missing.length > 0) {
    logger.error({ missing }, "weekly-digest: refusing to run under-configured");
    return NextResponse.json(
      { ok: false, error: "not_configured", missing },
      { status: 500 }
    );
  }

  let svc: ReturnType<typeof serviceSupabase>;
  try {
    // Throws (rather than no-ops) when the env is missing — catching it
    // here keeps a misconfigured deploy from returning a 500 with a
    // stack trace in the Actions log.
    svc = serviceSupabase();
  } catch (err) {
    logger.error({ err }, "weekly-digest: no service-role client");
    return NextResponse.json({ ok: false, error: "not_configured" }, { status: 500 });
  }

  const { since, until } = weekWindow(Date.now());
  const origin = normalizeAppOrigin(
    process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000"
  );

  // Which trees moved this week. change_log has no index on created_at
  // alone, but the table is small metadata and this runs once a week.
  const ACTIVITY_SCAN_CAP = 20_000;
  const { data: activity, error: activityErr } = await svc
    .from("change_log")
    .select("tree_id")
    .gte("created_at", since.toISOString())
    .lt("created_at", until.toISOString())
    .limit(ACTIVITY_SCAN_CAP);
  if (activityErr) {
    logger.error({ err: activityErr }, "weekly-digest: activity scan failed");
    return NextResponse.json({ ok: false, error: "query_failed" }, { status: 500 });
  }
  if ((activity ?? []).length >= ACTIVITY_SCAN_CAP) {
    // A truncated scan can silently drop a whole tree from the run, and
    // "nobody got a digest" looks exactly like "nothing changed".
    logger.warn(
      { cap: ACTIVITY_SCAN_CAP },
      "weekly-digest: activity scan hit its cap — some trees may be missing"
    );
  }

  let treeIds = [
    ...new Set((activity ?? []).map((r) => (r as { tree_id: string }).tree_id)),
  ];
  if (onlyTree) treeIds = treeIds.filter((id) => id === onlyTree);

  const results: TreeResult[] = [];
  const deadline = Date.now() + DEADLINE_MS;
  let sentThisRun = 0;
  let sampleHtml: string | null = null;

  for (const treeId of treeIds) {
    if (Date.now() > deadline && !dryRun) {
      results.push({
        treeId,
        treeName: "",
        changes: 0,
        sent: 0,
        skipped: 0,
        reason: "out_of_time",
      });
      continue;
    }
    if (sentThisRun >= MAX_EMAILS_PER_RUN && !dryRun) {
      // No ledger row for this tree, and the window is anchored to the
      // week rather than to "now" — so a dispatch any time before next
      // Monday computes the same key and picks this tree up whole.
      results.push({
        treeId,
        treeName: "",
        changes: 0,
        sent: 0,
        skipped: 0,
        reason: "run_cap_reached",
      });
      continue;
    }

    try {
      const outcome = await digestOneTree({
        svc,
        treeId,
        since,
        until,
        origin,
        dryRun,
        deadline,
        remainingBudget: MAX_EMAILS_PER_RUN - sentThisRun,
        onSample: (html) => {
          if (!sampleHtml) sampleHtml = html;
        },
      });
      sentThisRun += outcome.sent;
      results.push(outcome);
    } catch (err) {
      // One broken tree must not cost every other tree its digest.
      logger.error({ err, treeId }, "weekly-digest: tree failed");
      results.push({
        treeId,
        treeName: "",
        changes: 0,
        sent: 0,
        skipped: 0,
        reason: "error",
      });
    }
  }

  return NextResponse.json({
    ok: true,
    dryRun,
    window: { since: since.toISOString(), until: until.toISOString() },
    trees: results,
    sent: sentThisRun,
    ...(dryRun && sampleHtml ? { sampleHtml } : {}),
  });
}

async function digestOneTree(args: {
  svc: ReturnType<typeof serviceSupabase>;
  treeId: string;
  since: Date;
  until: Date;
  origin: string;
  dryRun: boolean;
  deadline: number;
  remainingBudget: number;
  onSample: (html: string) => void;
}): Promise<TreeResult> {
  const { svc, treeId, since, until, origin, dryRun, onSample } = args;

  const { data: tree, error: treeErr } = await svc
    .from("trees")
    .select("id, name")
    .eq("id", treeId)
    .maybeSingle();
  if (treeErr) throw new Error(treeErr.message);
  const treeName = (tree as { name?: string } | null)?.name ?? "";
  const base: TreeResult = { treeId, treeName, changes: 0, sent: 0, skipped: 0 };
  if (!tree) return { ...base, reason: "tree_gone" };

  // Every query below is error-checked and throws to the per-tree catch.
  // Reading `data` alone would be quietly catastrophic here: a failed
  // profiles read yields an empty opt-out map, and everyone who
  // unsubscribed gets mailed anyway.
  const { data: memberRows, error: memberErr } = await svc
    .from("memberships")
    .select("user_id, role")
    .eq("tree_id", treeId);
  if (memberErr) throw new Error(memberErr.message);
  const members = (memberRows ?? []) as Array<{ user_id: string; role: string }>;
  if (members.length < MIN_MEMBERS) {
    return { ...base, reason: "solo_tree" };
  }

  // Two views of the same week: what an owner/admin may see, and what
  // everyone else may. The RPC has no caller identity to work it out
  // per member, which is exactly why it takes the flag.
  const [privilegedRows, plainRows] = await Promise.all([
    fetchRows(svc, treeId, since, until, true),
    fetchRows(svc, treeId, since, until, false),
  ]);

  const profileIds = members.map((m) => m.user_id);
  const { data: profileRows, error: profileErr } = await svc
    .from("profiles")
    .select("id, locale, digest_opt_out")
    .in("id", profileIds);
  if (profileErr) throw new Error(profileErr.message);
  const profiles = new Map(
    ((profileRows ?? []) as Array<{
      id: string;
      locale: string;
      digest_opt_out: boolean;
    }>).map((p) => [p.id, p])
  );

  // buildDigest is per (variant, locale) — at most four combinations for
  // a tree — so it's computed once and shared. The RENDER can't be
  // shared: every footer carries that reader's own unsubscribe link.
  const contentCache = new Map<string, DigestContent>();
  const contentFor = (r: Recipient): DigestContent => {
    const key = `${r.privileged}:${r.locale}`;
    let content = contentCache.get(key);
    if (!content) {
      content = buildDigest(
        r.privileged ? privilegedRows : plainRows,
        r.locale,
        treeName
      );
      contentCache.set(key, content);
    }
    return content;
  };

  const recipients: Recipient[] = [];
  let skipped = 0;
  for (const member of members) {
    const profile = profiles.get(member.user_id);
    if (profile?.digest_opt_out) {
      skipped += 1;
      continue;
    }
    const privileged = member.role === "owner" || member.role === "admin";
    // Nothing this member is allowed to see changed — a "0 changes"
    // email is worse than no email.
    if (!privileged && plainRows.length === 0) {
      skipped += 1;
      continue;
    }
    // profiles has no email column by design (0026): auth.users is the
    // only source, and it's one admin call per member. N is a family.
    const { data: authUser, error: authErr } =
      await svc.auth.admin.getUserById(member.user_id);
    // A blip here would silently cost this member their week, and the
    // ledger row below would say the tree was done. Fail the tree.
    if (authErr) throw new Error(authErr.message);
    const email = authUser?.user?.email ?? null;
    if (!email) {
      skipped += 1;
      continue;
    }
    recipients.push({
      userId: member.user_id,
      email,
      locale: asLocale(profile?.locale),
      privileged,
    });
  }

  const mailable = recipients.filter((r) => contentFor(r).total > 0);
  skipped += recipients.length - mailable.length;

  // Claim the week only if the whole tree fits in what's left of this
  // run. The ledger has no per-recipient granularity, so a tree that is
  // served halfway is a tree whose other half never gets that week at
  // all. Leaving it unclaimed instead means a dispatch any time before
  // next Monday picks it up whole — the window is week-anchored, so the
  // retry computes the identical key.
  const estimatedMs = mailable.length * (SEND_SPACING_MS + PER_SEND_ESTIMATE_MS);
  if (!dryRun && mailable.length > args.remainingBudget) {
    return { ...base, skipped, reason: "run_cap_reached" };
  }
  if (!dryRun && Date.now() + estimatedMs > args.deadline) {
    return { ...base, skipped, reason: "out_of_time" };
  }

  // The ledger row is the lock, and it goes in BEFORE anything is sent.
  // Losing a week to a crash between the insert and the first send is
  // the better failure: a duplicate digest is the one mistake a reader
  // notices and resents.
  let runId: string | null = null;
  if (!dryRun) {
    const { data: inserted, error: runErr } = await svc
      .from("digest_runs")
      .upsert(
        {
          tree_id: treeId,
          period_start: since.toISOString(),
          period_end: until.toISOString(),
        },
        { onConflict: "tree_id,period_end", ignoreDuplicates: true }
      )
      .select("id");
    if (runErr) throw new Error(runErr.message);
    if (!inserted || inserted.length === 0) {
      return { ...base, reason: "already_sent" };
    }
    runId = (inserted[0] as { id: string }).id;
  }

  let sent = 0;

  for (const recipient of mailable) {
    const content = contentFor(recipient);
    const ctaUrl = `${origin}/t/${treeId}/changes`;
    const unsubscribeUrl = unsubUrl(origin, recipient.userId);
    const element = (
      <DigestEmail
        appName={APP_NAME[recipient.locale]}
        preheader={content.preheader}
        headline={content.headline}
        intro={content.intro}
        countsLine={content.countsLine}
        actorsLine={content.actorsLine}
        lines={content.lines}
        moreLine={content.moreLine}
        cta={content.cta}
        ctaUrl={ctaUrl}
        unsubscribeLabel={content.unsubscribeLabel}
        unsubscribeUrl={unsubscribeUrl}
        footer={content.footer}
        lang={recipient.locale}
      />
    );
    const html = await render(element);
    const text = await render(element, { plainText: true });

    if (dryRun) {
      // Only ever sample the ordinary-member variant. The privileged one
      // names hidden persons and says medical documents were attached,
      // and CRON_SECRET is a trigger credential — it should not double
      // as a way to read a tree's private history.
      if (!recipient.privileged) onSample(html);
      skipped += 1;
      continue;
    }

    // sendEmail never throws — a provider outage returns {sent:false}
    // and this loop keeps going for everyone else.
    const result = await sendEmail({
      to: recipient.email,
      subject: content.subject,
      html,
      text,
      headers: {
        "List-Unsubscribe": `<${unsubscribeUrl}>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      },
    });
    if (result.sent) {
      sent += 1;
    } else {
      skipped += 1;
      logger.warn(
        { treeId, reason: result.reason },
        "weekly-digest: send skipped"
      );
    }
    if (SEND_SPACING_MS > 0) {
      await new Promise((resolve) => setTimeout(resolve, SEND_SPACING_MS));
    }
  }

  if (runId) {
    await svc
      .from("digest_runs")
      .update({ sent_count: sent, skipped_count: skipped })
      .eq("id", runId);
  }

  return {
    treeId,
    treeName,
    changes: privilegedRows.length,
    sent,
    skipped,
  };
}

async function fetchRows(
  svc: ReturnType<typeof serviceSupabase>,
  treeId: string,
  since: Date,
  until: Date,
  privileged: boolean
): Promise<ChangeRow[]> {
  const { data, error } = await svc.rpc("list_tree_changes_for_digest", {
    p_tree_id: treeId,
    p_since: since.toISOString(),
    p_until: until.toISOString(),
    p_privileged: privileged,
  });
  if (error) throw new Error(error.message);
  // The RPC omits is_self — it has no caller to be relative to — so the
  // digest names everyone in the third person.
  return ((data ?? []) as Array<Omit<ChangeRow, "is_self">>).map((row) => ({
    ...row,
    is_self: false,
  }));
}
