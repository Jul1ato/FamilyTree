import { collaborationLabels } from "@/lib/collaboration/labels";
import { NextResponse, type NextRequest } from "next/server";
import { render } from "@react-email/render";
import DigestEmail from "@/emails/DigestEmail";
import { serviceSupabase } from "@/lib/supabase/service";
import { sendEmail } from "@/lib/email";
import { buildDigest, type DigestContent } from "@/lib/digest/render";
import { unsubUrl } from "@/lib/digest/unsub-token";
import { cronSecretOk } from "@/lib/digest/cron-auth";
import { cadenceWindow } from "@/lib/digest/cadence";
import {
  fetchAllTreeEmailSettings,
  TREE_EMAIL_DEFAULTS,
  type TreeRoleName,
} from "@/lib/digest/tree-email-settings";
import { normalizeAppOrigin } from "@/lib/app-origin";
import { aiConfigured } from "@/lib/ai/client";
import {
  buildDigestSummaryInput,
  generateDigestSummary,
} from "@/lib/ai/digest-summary";
import type { Locale } from "@/lib/i18n/translations";
import type { ChangeRow } from "@/lib/changes/types";
import logger from "@/lib/logger";

// "This week in your family tree" — except each tree decides what "this
// week" means. Dispatched daily from GitHub Actions.
//
// Vercel cron isn't on this plan and Supabase pg_cron can't render React,
// so the scheduler is a workflow that curls this route with a shared
// secret (.github/workflows/weekly-digest.yml). rejectCrossSite passes a
// header-less server-to-server request by design (csrf.ts:12-14), which
// means the Bearer check below is the ONLY thing guarding a route that
// can email every member of every tree.
//
// THE DISPATCH DOES NOT DECIDE WHEN. It fires every morning; each tree's
// own cadence (tree_email_settings, 0058) decides which period has just
// completed, and the ledger decides whether that period has already been
// mailed. There is no "is today the send day" check anywhere — a weekly
// tree simply finds its row already there on the other six mornings.
//
// Which is the same property that has always made this route safe to run
// twice: the ledger row goes in before the first send, and a run that
// finds the row already there does nothing at all.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// The same ceiling the story cron runs under, and for the same reason:
// a summary is one Opus call of 30-90s, and a run that the platform
// kills mid-loop never writes its counts back.
export const maxDuration = 300;

/**
 * Stop sending with time to spare rather than being killed mid-loop.
 * 50 emails at the pacing below is ~30s of deliberate waiting before any
 * real work, so the ceiling is close enough to matter — and a run that
 * is terminated by the platform never gets to write its counts back.
 */
const DEADLINE_MS = 270_000;

/** Resend's free tier allows ~100/day; leave room for transactional mail. */
const MAX_EMAILS_PER_RUN = 50;
/**
 * Trees that may pay for an AI opening in one run. Deliberately small,
 * like the story cron's — but the failure mode is the opposite one:
 * running out of this budget skips the SUMMARY, never the digest. A
 * tree beyond the cap is mailed today without an opening rather than
 * left for tomorrow, because the changes are the point and the summary
 * is not.
 */
const MAX_AI_TREES_PER_RUN = 3;
/** What one summary costs, for the headroom check before asking for one. */
const AI_CALL_ESTIMATE_MS = 90_000;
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
  /** This tree's cadence, and the period it resolved to. Null when off. */
  frequency?: string;
  window?: { since: string; until: string } | null;
  /** Whether a model wrote this tree's opening paragraph. */
  ai?: boolean;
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
    return NextResponse.json(
      { ok: false, error: "not_configured" },
      { status: 500 },
    );
  }
  if (!cronSecretOk(req.headers.get("authorization"), expected)) {
    return NextResponse.json(
      { ok: false, error: "unauthorized" },
      { status: 401 },
    );
  }

  const dryRun = req.nextUrl.searchParams.get("dryRun") === "1";
  const onlyTree = req.nextUrl.searchParams.get("tree");
  if (onlyTree && !UUID_RE.test(onlyTree)) {
    return NextResponse.json({ ok: false, error: "bad_tree" }, { status: 400 });
  }

  // Manual recovery window — the README's "delete the ledger row and
  // re-dispatch" story covers a missed PERIOD; this covers the other
  // case, where the boundary that would have caught real activity has
  // already passed uncomputed (e.g. a tree's cadence changed after the
  // fact) and no future boundary will ever re-cover it. Same auth as
  // everything else on this route — this is not a new privilege, just a
  // different way to pick the window an already-privileged caller could
  // already choose by waiting.
  //
  // Requires `tree` too: a manual window is a single-tree, single-use
  // decision, not something to apply blindly across every tree in one
  // dispatch. Still respects `off` below — an operator override should
  // not undo a family's explicit choice to not receive this mail.
  const sinceParam = req.nextUrl.searchParams.get("since");
  const untilParam = req.nextUrl.searchParams.get("until");
  let manualWindow: { since: Date; until: Date } | null = null;
  if (sinceParam || untilParam) {
    if (!sinceParam || !untilParam || !onlyTree) {
      return NextResponse.json(
        {
          ok: false,
          error: "bad_window",
          detail: "since, until and tree are all required together",
        },
        { status: 400 },
      );
    }
    const since = new Date(sinceParam);
    const until = new Date(untilParam);
    if (
      Number.isNaN(since.getTime()) ||
      Number.isNaN(until.getTime()) ||
      since >= until
    ) {
      return NextResponse.json(
        { ok: false, error: "bad_window" },
        { status: 400 },
      );
    }
    manualWindow = { since, until };
  }

  // Everything a real send needs, checked BEFORE any ledger row is
  // written. Each of these used to fail deeper in: the tree got marked
  // as done, nothing was mailed, and the workflow went green. A week is
  // not recoverable once its ledger row exists, so a misconfiguration
  // has to be a loud 500 up here instead.
  //
  // ANTHROPIC_API_KEY is deliberately NOT in this list, unlike in the
  // story cron. A digest without its AI opening is a complete digest;
  // refusing to run without a key would turn a nice-to-have into a
  // reason a family stops hearing what changed.
  const missing = [
    !process.env.DIGEST_UNSUB_SECRET ? "DIGEST_UNSUB_SECRET" : null,
    // Only for a real run — a dry run renders and sends nothing.
    !dryRun && !process.env.RESEND_API_KEY ? "RESEND_API_KEY" : null,
    !dryRun && !process.env.NEXT_PUBLIC_SITE_URL
      ? "NEXT_PUBLIC_SITE_URL"
      : null,
  ].filter((v): v is string => v !== null);
  if (missing.length > 0) {
    logger.error(
      { missing },
      "weekly-digest: refusing to run under-configured",
    );
    return NextResponse.json(
      { ok: false, error: "not_configured", missing },
      { status: 500 },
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
    return NextResponse.json(
      { ok: false, error: "not_configured" },
      { status: 500 },
    );
  }

  const origin = normalizeAppOrigin(
    process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000",
  );

  // Every tree, oldest first for a stable order — the same enumeration
  // the story cron does. This used to scan change_log for trees that had
  // moved, which was cheaper but no longer possible: each tree's window
  // now depends on its own cadence, so there is no single week to scan
  // for. A tree with nothing to report costs two RPCs and bails at
  // "no_changes" below, before any per-member work.
  let query = svc.from("trees").select("id, name").order("created_at");
  if (onlyTree) query = query.eq("id", onlyTree);
  const { data: treeRows, error: treesErr } = await query;
  if (treesErr) {
    logger.error({ err: treesErr }, "weekly-digest: tree scan failed");
    return NextResponse.json(
      { ok: false, error: "query_failed" },
      { status: 500 },
    );
  }
  const trees = (treeRows ?? []) as Array<{ id: string; name: string }>;

  // One query for every tree's settings; absent rows mean the defaults,
  // which are exactly the behaviour this route had before 0058. Throws
  // rather than degrading — quietly defaulting the whole table would
  // re-enable digests that families have switched off.
  let settingsByTree;
  try {
    settingsByTree = await fetchAllTreeEmailSettings(svc);
  } catch (err) {
    logger.error({ err }, "weekly-digest: settings read failed");
    return NextResponse.json(
      { ok: false, error: "query_failed" },
      { status: 500 },
    );
  }

  const results: TreeResult[] = [];
  const deadline = Date.now() + DEADLINE_MS;
  let sentThisRun = 0;
  let aiTreesThisRun = 0;
  let sampleHtml: string | null = null;

  for (const tree of trees) {
    const settings = settingsByTree.get(tree.id) ?? TREE_EMAIL_DEFAULTS;
    const frequency = settings.digestFrequency;
    const blank: TreeResult = {
      treeId: tree.id,
      treeName: tree.name,
      changes: 0,
      sent: 0,
      skipped: 0,
      frequency,
    };

    // Checked before the clock and the budget, and honoured in a dry run
    // too: a tree that has switched the digest off is not waiting for a
    // quieter moment, and a preview of an email it will never receive is
    // a misleading answer.
    const window =
      manualWindow && tree.id === onlyTree
        ? manualWindow
        : cadenceWindow(frequency, Date.now());
    if (!window) {
      results.push({ ...blank, reason: "disabled", window: null });
      continue;
    }

    if (Date.now() > deadline && !dryRun) {
      results.push({ ...blank, reason: "out_of_time" });
      continue;
    }
    if (sentThisRun >= MAX_EMAILS_PER_RUN && !dryRun) {
      // No ledger row for this tree, and the window is anchored to the
      // calendar rather than to "now" — so tomorrow's dispatch computes
      // the same key and picks this tree up whole.
      results.push({ ...blank, reason: "run_cap_reached" });
      continue;
    }

    try {
      const outcome = await digestOneTree({
        svc,
        tree,
        since: window.since,
        until: window.until,
        roles: settings.digestRoles,
        origin,
        dryRun,
        deadline,
        remainingBudget: MAX_EMAILS_PER_RUN - sentThisRun,
        aiBudget: MAX_AI_TREES_PER_RUN - aiTreesThisRun,
        onSample: (html) => {
          if (!sampleHtml) sampleHtml = html;
        },
      });
      sentThisRun += outcome.sent;
      if (outcome.ai) aiTreesThisRun += 1;
      results.push({
        ...outcome,
        frequency,
        window: {
          since: window.since.toISOString(),
          until: window.until.toISOString(),
        },
      });
    } catch (err) {
      // One broken tree must not cost every other tree its digest.
      logger.error({ err, treeId: tree.id }, "weekly-digest: tree failed");
      results.push({ ...blank, reason: "error" });
    }
  }

  return NextResponse.json({
    ok: true,
    dryRun,
    trees: results,
    sent: sentThisRun,
    ...(dryRun && sampleHtml ? { sampleHtml } : {}),
  });
}

async function digestOneTree(args: {
  svc: ReturnType<typeof serviceSupabase>;
  tree: { id: string; name: string };
  since: Date;
  until: Date;
  roles: TreeRoleName[];
  origin: string;
  dryRun: boolean;
  deadline: number;
  remainingBudget: number;
  /** Model calls this run has left. Zero means "send it without one". */
  aiBudget: number;
  onSample: (html: string) => void;
}): Promise<TreeResult> {
  const { svc, tree, since, until, roles, origin, dryRun, onSample } = args;
  const treeId = tree.id;
  const treeName = tree.name;
  const base: TreeResult = {
    treeId,
    treeName,
    changes: 0,
    sent: 0,
    skipped: 0,
  };

  // Cheapest disqualifier first, and the one that matters most now that
  // the dispatch is daily: has this period already been mailed? The
  // insert further down is the real lock (two concurrent runs both pass
  // this check), but reading it here is what keeps six mornings out of
  // seven at one query for a weekly tree.
  const { data: already, error: alreadyErr } = await svc
    .from("digest_runs")
    .select("id")
    .eq("tree_id", treeId)
    .eq("period_end", until.toISOString())
    .maybeSingle();
  if (alreadyErr) throw new Error(alreadyErr.message);
  if (already && !dryRun) return { ...base, reason: "already_sent" };

  // Every query below is error-checked and throws to the per-tree catch.
  // Reading `data` alone would be quietly catastrophic here: a failed
  // profiles read yields an empty opt-out map, and everyone who
  // unsubscribed gets mailed anyway.
  const { data: memberRows, error: memberErr } = await svc
    .from("memberships")
    .select("user_id, role")
    .eq("tree_id", treeId);
  if (memberErr) throw new Error(memberErr.message);
  const members = (memberRows ?? []) as Array<{
    user_id: string;
    role: string;
  }>;
  // Counted over everyone, not over the addressed roles: a family of
  // five that has narrowed the digest to its owner is still a family.
  if (members.length < MIN_MEMBERS) {
    return { ...base, reason: "solo_tree" };
  }

  // Who the tree addresses. The raw membership role, deliberately — the
  // owner-heal that trees.owner_id gets in the UI is not applied here,
  // for the same reason the privileged check below reads the raw role.
  const addressed = members.filter((m) =>
    roles.includes(m.role as TreeRoleName),
  );
  if (addressed.length === 0) {
    return { ...base, reason: "no_recipients" };
  }

  // Two views of the same period: what an owner/admin may see, and what
  // everyone else may. The RPC has no caller identity to work it out
  // per member, which is exactly why it takes the flag.
  const [privilegedRows, plainRows] = await Promise.all([
    fetchRows(svc, treeId, since, until, true),
    fetchRows(svc, treeId, since, until, false),
  ]);

  // The privileged rows are a superset of the plain ones (0050 only ever
  // filters rows OUT for non-privileged readers), so an empty privileged
  // set means nothing at all happened. Bailing here is what the old
  // change_log scan used to do by never enumerating the tree: without
  // it, every quiet tree would write a sent_count=0 ledger row and burn
  // an admin lookup per member, every morning.
  const { error: deliveryError } = await svc.rpc("collaboration_deliver", {
    p_limit: 1000,
    p_tree: treeId,
  });
  if (deliveryError) throw new Error("Collaboration delivery unavailable");
  const { data: collaborationRows, error: collaborationError } = await svc.rpc(
    "collaboration_digest",
    {
      p_tree: treeId,
      p_since: since.toISOString(),
      p_until: until.toISOString(),
    },
  );
  if (collaborationError) throw new Error("Collaboration digest unavailable");
  const collaborationCounts = new Map<string, number>(
    (collaborationRows ?? []).map((r: { user_id: string; updates: number }) => [
      r.user_id,
      Number(r.updates),
    ]),
  );
  if (privilegedRows.length === 0 && collaborationCounts.size === 0) {
    return { ...base, reason: "no_changes" };
  }

  // Who "A member" actually is. Done once for the tree, over the
  // privileged rows because they are the superset.
  const actorNames = await resolveActorNames(svc, privilegedRows);

  // Vondsten's nightly scan, counted over the same window. Best-effort:
  // a failed count costs the digest one line, never the whole send —
  // there is already real news in this tree this week regardless.
  let hintsCount = 0;
  try {
    const { count, error: hintsErr } = await svc
      .from("record_hints")
      .select("id", { count: "exact", head: true })
      .eq("tree_id", treeId)
      .gte("found_at", since.toISOString())
      .lt("found_at", until.toISOString());
    if (hintsErr) throw hintsErr;
    hintsCount = count ?? 0;
  } catch (err) {
    logger.warn({ err, treeId }, "weekly-digest: hints count unavailable");
  }

  const profileIds = addressed.map((m) => m.user_id);
  const { data: profileRows, error: profileErr } = await svc
    .from("profiles")
    .select("id, locale, digest_opt_out")
    .in("id", profileIds);
  if (profileErr) throw new Error(profileErr.message);
  const profiles = new Map(
    (
      (profileRows ?? []) as Array<{
        id: string;
        locale: string;
        digest_opt_out: boolean;
      }>
    ).map((p) => [p.id, p]),
  );

  const recipients: Recipient[] = [];
  let skipped = 0;
  for (const member of addressed) {
    const profile = profiles.get(member.user_id);
    if (profile?.digest_opt_out) {
      skipped += 1;
      continue;
    }
    const privileged = member.role === "owner" || member.role === "admin";
    // Nothing this member is allowed to see changed — a "0 changes"
    // email is worse than no email.
    if (
      !privileged &&
      plainRows.length === 0 &&
      !collaborationCounts.get(member.user_id)
    ) {
      skipped += 1;
      continue;
    }
    // profiles has no email column by design (0026): auth.users is the
    // only source, and it's one admin call per member. N is a family.
    const { data: authUser, error: authErr } = await svc.auth.admin.getUserById(
      member.user_id,
    );
    // A blip here would silently cost this member their digest, and the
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

  // The opening paragraph, if a model is reachable and there is room in
  // this run for one. EVERY failure mode here is a warning and a digest
  // without a summary — an unset key, a disabled organisation, a
  // refusal, a timeout, a 500. None of them may reach the per-tree
  // catch, because that would cost a family the changes as well.
  //
  // Built from the PLAIN rows for every reader: the summary must never
  // contain something an ordinary member's own email doesn't.
  const aiByLocale = new Map<Locale, string[]>();
  const locales = [...new Set(recipients.map((r) => r.locale))];
  const sendEstimateMs = dryRun
    ? 0
    : recipients.length * (SEND_SPACING_MS + PER_SEND_ESTIMATE_MS);
  if (aiConfigured() && args.aiBudget > 0 && plainRows.length > 0) {
    for (const locale of locales) {
      // Leave room to actually send afterwards; an email that arrives
      // beats an opening that never got written.
      if (Date.now() + AI_CALL_ESTIMATE_MS + sendEstimateMs > args.deadline)
        break;
      try {
        const input = buildDigestSummaryInput(
          plainRows,
          locale,
          treeName,
          { since, until },
          actorNames,
        );
        // Locale-independent: nothing survived the filters, so there is
        // nothing to summarize in any language.
        if (!input) break;
        const paragraphs = await generateDigestSummary(input, locale);
        if (paragraphs) aiByLocale.set(locale, paragraphs);
      } catch (err) {
        logger.warn({ err, treeId }, "weekly-digest: summary unavailable");
        break;
      }
    }
  }

  // buildDigest is per (variant, locale) — at most four combinations for
  // a tree — so it's computed once and shared. The RENDER can't be
  // shared: every footer carries that reader's own unsubscribe link.
  //
  // Deliberately built AFTER the summary above: a cached content object
  // is the finished email, and one cached a moment too early would be
  // the version without the opening.
  const contentCache = new Map<string, DigestContent>();
  const contentFor = (r: Recipient): DigestContent => {
    const key = `${r.privileged}:${r.locale}`;
    let content = contentCache.get(key);
    if (!content) {
      content = buildDigest(
        r.privileged ? privilegedRows : plainRows,
        r.locale,
        treeName,
        { actorNames, aiSummary: aiByLocale.get(r.locale) ?? null, hintsCount },
      );
      contentCache.set(key, content);
    }
    return content;
  };

  const mailable = recipients.filter(
    (r) =>
      contentFor(r).total > 0 || (collaborationCounts.get(r.userId) ?? 0) > 0,
  );
  skipped += recipients.length - mailable.length;

  // Claim the period only if the whole tree fits in what's left of this
  // run. The ledger has no per-recipient granularity, so a tree that is
  // served halfway is a tree whose other half never gets that period at
  // all. Leaving it unclaimed instead means a later dispatch picks it up
  // whole — the window is calendar-anchored, so every run inside the
  // period computes the identical key.
  const estimatedMs =
    mailable.length * (SEND_SPACING_MS + PER_SEND_ESTIMATE_MS);
  if (!dryRun && mailable.length > args.remainingBudget) {
    // `ai` reports what was SPENT, not what was sent: a summary that was
    // generated and then not mailed still cost the run a model call.
    return {
      ...base,
      skipped,
      reason: "run_cap_reached",
      ai: aiByLocale.size > 0,
    };
  }
  if (!dryRun && Date.now() + estimatedMs > args.deadline) {
    return { ...base, skipped, reason: "out_of_time", ai: aiByLocale.size > 0 };
  }

  // The ledger row is the lock, and it goes in BEFORE anything is sent.
  // Losing a period to a crash between the insert and the first send is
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
        { onConflict: "tree_id,period_end", ignoreDuplicates: true },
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
    // The run may spend minutes preparing summaries. Recheck membership and
    // opt-out immediately before rendering any recipient's email.
    const [
      { data: liveMember, error: memberError },
      { data: liveProfile, error: profileError },
    ] = await Promise.all([
      svc
        .from("memberships")
        .select("role")
        .eq("tree_id", treeId)
        .eq("user_id", recipient.userId)
        .maybeSingle(),
      svc
        .from("profiles")
        .select("digest_opt_out")
        .eq("id", recipient.userId)
        .maybeSingle(),
    ]);
    if (memberError || profileError)
      throw new Error("Digest recipient recheck failed");
    if (
      !liveMember ||
      liveProfile?.digest_opt_out ||
      !roles.includes(liveMember.role as TreeRoleName) ||
      (liveMember.role === "owner" || liveMember.role === "admin") !==
        recipient.privileged
    ) {
      skipped += 1;
      continue;
    }
    const { data: liveUpdates, error: updatesError } = await svc.rpc(
      "collaboration_digest",
      {
        p_tree: treeId,
        p_since: since.toISOString(),
        p_until: until.toISOString(),
      },
    );
    if (updatesError)
      throw new Error("Digest collaboration visibility recheck failed");
    collaborationCounts.set(
      recipient.userId,
      Number(
        (liveUpdates ?? []).find(
          (r: { user_id: string; updates: number }) =>
            r.user_id === recipient.userId,
        )?.updates ?? 0,
      ),
    );
    if (
      !contentFor(recipient).total &&
      !collaborationCounts.get(recipient.userId)
    ) {
      skipped += 1;
      continue;
    }
    const content = contentFor(recipient);
    const ctaUrl = `${origin}/t/${treeId}/changes`;
    const hintsUrl = `${origin}/t/${treeId}/records`;
    const unsubscribeUrl = unsubUrl(origin, recipient.userId);
    const element = (
      <DigestEmail
        appName={APP_NAME[recipient.locale]}
        preheader={
          content.total
            ? content.preheader
            : collaborationLabels(recipient.locale).digestIntro
        }
        headline={
          content.total
            ? content.headline
            : collaborationLabels(recipient.locale).digest
        }
        intro={
          content.total
            ? content.intro
            : collaborationLabels(recipient.locale).digestIntro
        }
        ai={content.ai ?? undefined}
        countsLine={content.total ? content.countsLine : ""}
        collaborationLine={
          collaborationCounts.get(recipient.userId)
            ? `${collaborationLabels(recipient.locale).digest}: ${collaborationCounts.get(recipient.userId)}`
            : undefined
        }
        collaborationUrl={`${origin}/t/${treeId}/inbox`}
        actorsLine={content.actorsLine}
        lines={content.lines}
        moreLine={content.moreLine}
        cta={
          content.total
            ? content.cta
            : collaborationLabels(recipient.locale).inbox
        }
        ctaUrl={content.total ? ctaUrl : `${origin}/t/${treeId}/inbox`}
        hintsLine={content.hintsLine}
        hintsCta={content.hintsCta}
        hintsUrl={hintsUrl}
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
      subject: content.total
        ? content.subject
        : `${treeName} — ${collaborationLabels(recipient.locale).digest}`,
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
        "weekly-digest: send skipped",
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
    ai: aiByLocale.size > 0,
  };
}

/**
 * A name for every actor whose row snapshot doesn't have one.
 *
 * change_log stores the actor's display_name at write time (0047), and
 * a member who has never set one leaves that column null forever —
 * which is how a whole digest came to be written by "A member". The
 * chain here is snapshot (already on the row) → the name they have set
 * since → nothing, and "A member" as before.
 *
 * There used to be a step between those last two: the local part of the
 * member's email address. It was justified on the grounds that "every
 * member of a tree already sees every other member's full address on
 * the members page" — which was simply not true. That page is gated to
 * owners and admins (canManageMembers), so the digest was mailing
 * "admin" to every viewer in the tree on the strength of a
 * disclosure that never existed. Since 0075 a member's real display
 * name is readable by their peers and settable by them at /account,
 * which is the honest way to be named here; an address they chose for
 * their inbox is not a name they chose for their family.
 *
 * Nothing here throws. Unlike the reads around it, a failure costs
 * nobody their digest and leaks nothing — it just puts the old
 * placeholder back — so a blip in one lookup must not lose the tree its
 * whole mailing.
 */
async function resolveActorNames(
  svc: ReturnType<typeof serviceSupabase>,
  rows: ChangeRow[],
): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  const unresolved = [
    ...new Set(
      rows
        .filter((r): r is ChangeRow & { actor_id: string } =>
          Boolean(r.actor_id && !r.actor_name),
        )
        .map((r) => r.actor_id),
    ),
  ];
  if (unresolved.length === 0) return names;

  const { data, error } = await svc
    .from("profiles")
    .select("id, display_name")
    .in("id", unresolved);
  if (error) {
    logger.warn({ err: error }, "weekly-digest: actor name lookup failed");
    return names;
  }
  for (const profile of (data ?? []) as Array<{
    id: string;
    display_name: string | null;
  }>) {
    const name = profile.display_name?.trim();
    if (name) names.set(profile.id, name);
  }

  // Anyone still unnamed is left out of the map on purpose. The
  // renderer already handles it well: each sentence says "A member",
  // and the "most active" line drops them rather than printing a
  // placeholder as if it were a person's name.
  return names;
}

async function fetchRows(
  svc: ReturnType<typeof serviceSupabase>,
  treeId: string,
  since: Date,
  until: Date,
  privileged: boolean,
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
