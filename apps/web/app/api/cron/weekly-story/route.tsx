import { NextResponse, type NextRequest } from "next/server";
import { render } from "@react-email/render";
import StoryEmail from "@/emails/StoryEmail";
import { serviceSupabase } from "@/lib/supabase/service";
import { sendEmail } from "@/lib/email";
import { unsubUrl } from "@/lib/digest/unsub-token";
import { cronSecretOk } from "@/lib/digest/cron-auth";
import { cadenceWindow } from "@/lib/digest/cadence";
import {
  fetchAllTreeEmailSettings,
  TREE_EMAIL_DEFAULTS,
  type TreeRoleName,
} from "@/lib/digest/tree-email-settings";
import { normalizeAppOrigin } from "@/lib/app-origin";
import { normalizeTreePayload } from "@/lib/tree/fetch";
import { buildIndexes } from "@/lib/tree/indexes";
import {
  assembleDossier,
  dossierIsThin,
  generateStory,
  selectProtagonist,
  type GeneratedStory,
} from "@/lib/ai/story";
import { aiConfigured } from "@/lib/ai/client";
import { translate, type Locale } from "@/lib/i18n/translations";
import type { TreePayload } from "@/lib/tree/types";
import logger from "@/lib/logger";

// "This week's story", from GitHub Actions — weekly unless the tree has
// asked for a fortnight or a month (tree_email_settings, 0058).
//
// Sibling of weekly-digest: same trigger (Actions curls it with the
// shared secret, because Vercel cron isn't on this plan), same
// calendar-anchored ledger, same rule that the ledger row goes in BEFORE
// the first send so a crash costs a period rather than sending twice,
// and the same principle that the dispatch never decides when — the
// tree's cadence and the ledger do. Sunday on purpose: the digest goes
// out in the mornings, Resend's free tier is ~100 mails a day, and the
// two mailings should never compete for it.
//
// No daily cadence here, unlike the digest. One story is one model call
// per tree per locale, and the rotation would run out of ancestors
// worth a whole letter inside a fortnight.
//
// What is different: this one calls a model, so it is slow (30-90s of
// generation per locale) and it costs money. Hence the tighter tree cap
// and the longer deadline.
//
// PRIVACY. The payload comes from get_tree_payload_slim with
// p_include_hidden=false. That RPC is security invoker and its effective
// flag is `p_include_hidden AND can_manage_privacy(tree)`; under this
// route's service-role connection there is no auth.uid(), so
// can_manage_privacy() is false and hidden persons are excluded twice
// over. Everything downstream then filters to alive === false, so no
// living relative is ever named — they are reduced to a count in the
// dossier and the model is told it may not go further.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Stop with time to spare rather than being killed mid-loop. A run that
 * the platform terminates never writes its counts back, and — worse —
 * may have claimed a period it did not finish.
 */
const DEADLINE_MS = 270_000;

/**
 * Trees per run. Deliberately small: one story is one Opus call, and a
 * tree that doesn't fit is simply left unclaimed for the next dispatch,
 * which computes the same calendar-anchored key and picks it up whole.
 *
 * If the deployment's plan caps functions at 60s, drop this to 1 — the
 * ledger makes repeated dispatches safe, and Actions can be re-fired.
 */
const MAX_TREES_PER_RUN = 3;
/** Resend's free tier allows ~100/day; leave room for transactional mail. */
const MAX_STORY_EMAILS_PER_RUN = 30;
/** Gap between sends. Politeness towards the provider, not a rate limit. */
const SEND_SPACING_MS = 600;
/** A tree with one member is a private notebook, not a family project. */
const MIN_MEMBERS = 2;
/** How many past weeks' subjects to exclude when picking this one. */
const ROTATION_LOOKBACK = 8;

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
}

interface TreeResult {
  treeId: string;
  treeName: string;
  subject: string;
  sent: number;
  skipped: number;
  reason?: string;
  /** This tree's cadence, and the period it resolved to. Null when off. */
  frequency?: string;
  window?: { since: string; until: string } | null;
}

function asLocale(v: unknown): Locale {
  return v === "en" ? "en" : "nl";
}

export async function GET(req: NextRequest) {
  const expected = process.env.CRON_SECRET;
  if (!expected) {
    logger.error("weekly-story: CRON_SECRET is not set");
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

  // Checked BEFORE any ledger row is written. A period is not recoverable
  // once its row exists, so a misconfiguration has to be a loud 500 up
  // here rather than a tree quietly marked done with nothing sent.
  // ANTHROPIC_API_KEY is required even for a dry run — a dry run whose
  // whole point is to show the rendered story cannot render one without it.
  const missing = [
    !process.env.DIGEST_UNSUB_SECRET ? "DIGEST_UNSUB_SECRET" : null,
    !aiConfigured() ? "ANTHROPIC_API_KEY" : null,
    !dryRun && !process.env.RESEND_API_KEY ? "RESEND_API_KEY" : null,
    !dryRun && !process.env.NEXT_PUBLIC_SITE_URL ? "NEXT_PUBLIC_SITE_URL" : null,
  ].filter((v): v is string => v !== null);
  if (missing.length > 0) {
    logger.error({ missing }, "weekly-story: refusing to run under-configured");
    return NextResponse.json(
      { ok: false, error: "not_configured", missing },
      { status: 500 }
    );
  }

  let svc: ReturnType<typeof serviceSupabase>;
  try {
    svc = serviceSupabase();
  } catch (err) {
    logger.error({ err }, "weekly-story: no service-role client");
    return NextResponse.json({ ok: false, error: "not_configured" }, { status: 500 });
  }

  const origin = normalizeAppOrigin(
    process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000"
  );

  // Every tree, oldest first for a stable order. Nothing needs to have
  // happened for a story to be worth writing — a tree nobody has touched
  // in a year is exactly the one whose ancestors are worth a reminder.
  let query = svc.from("trees").select("id, name").order("created_at");
  if (onlyTree) query = query.eq("id", onlyTree);
  const { data: treeRows, error: treesErr } = await query;
  if (treesErr) {
    logger.error({ err: treesErr }, "weekly-story: tree scan failed");
    return NextResponse.json({ ok: false, error: "query_failed" }, { status: 500 });
  }
  const trees = (treeRows ?? []) as Array<{ id: string; name: string }>;

  // One query for every tree's settings; absent rows mean the defaults,
  // which are exactly the behaviour this route had before 0058. Throws
  // rather than degrading — quietly defaulting the whole table would
  // re-enable stories that families have switched off.
  let settingsByTree;
  try {
    settingsByTree = await fetchAllTreeEmailSettings(svc);
  } catch (err) {
    logger.error({ err }, "weekly-story: settings read failed");
    return NextResponse.json({ ok: false, error: "query_failed" }, { status: 500 });
  }

  const results: TreeResult[] = [];
  const deadline = Date.now() + DEADLINE_MS;
  let sentThisRun = 0;
  let treesDone = 0;
  let sampleHtml: string | null = null;

  for (const tree of trees) {
    const settings = settingsByTree.get(tree.id) ?? TREE_EMAIL_DEFAULTS;
    const frequency = settings.storyFrequency;

    // Before the caps, and honoured in a dry run too: a tree that has
    // switched stories off is not waiting for a free slot, and a preview
    // of a mail it will never receive is a misleading answer.
    const window = cadenceWindow(frequency, Date.now());
    if (!window) {
      results.push({ ...blank(tree, "disabled"), frequency, window: null });
      continue;
    }

    if (!dryRun && treesDone >= MAX_TREES_PER_RUN) {
      // No ledger row, and the window is calendar-anchored — a later
      // dispatch inside the same period computes the same key and picks
      // this tree up whole.
      results.push({ ...blank(tree, "run_cap_reached"), frequency });
      continue;
    }
    if (!dryRun && sentThisRun >= MAX_STORY_EMAILS_PER_RUN) {
      results.push({ ...blank(tree, "email_cap_reached"), frequency });
      continue;
    }
    if (Date.now() > deadline) {
      results.push({ ...blank(tree, "out_of_time"), frequency });
      continue;
    }

    try {
      const outcome = await storyForOneTree({
        svc,
        tree,
        since: window.since,
        until: window.until,
        roles: settings.storyRoles,
        origin,
        dryRun,
        onSample: (html) => {
          if (!sampleHtml) sampleHtml = html;
        },
      });
      sentThisRun += outcome.sent;
      // Only a tree that actually cost a model call counts against the
      // cap; skipped ones are free.
      if (outcome.subject) treesDone += 1;
      results.push({
        ...outcome,
        frequency,
        window: {
          since: window.since.toISOString(),
          until: window.until.toISOString(),
        },
      });
    } catch (err) {
      // One broken tree must not cost every other tree its story.
      logger.error({ err, treeId: tree.id }, "weekly-story: tree failed");
      results.push({ ...blank(tree, "error"), frequency });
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

function blank(tree: { id: string; name: string }, reason: string): TreeResult {
  return {
    treeId: tree.id,
    treeName: tree.name,
    subject: "",
    sent: 0,
    skipped: 0,
    reason,
  };
}

async function storyForOneTree(args: {
  svc: ReturnType<typeof serviceSupabase>;
  tree: { id: string; name: string };
  since: Date;
  until: Date;
  roles: TreeRoleName[];
  origin: string;
  dryRun: boolean;
  onSample: (html: string) => void;
}): Promise<TreeResult> {
  const { svc, tree, since, until, roles, origin, dryRun, onSample } = args;
  const treeId = tree.id;
  const base: TreeResult = {
    treeId,
    treeName: tree.name,
    subject: "",
    sent: 0,
    skipped: 0,
  };

  // Cheapest disqualifier first: has this period already been done? The
  // insert further down is the real lock (two concurrent runs both pass
  // this check), but reading it here saves a model call in the common
  // case of a re-fired workflow — and, now that a tree can ask for a
  // fortnight or a month, on every Sunday that is not its Sunday.
  const { data: already, error: alreadyErr } = await svc
    .from("story_runs")
    .select("id")
    .eq("tree_id", treeId)
    .eq("period_end", until.toISOString())
    .maybeSingle();
  if (alreadyErr) throw new Error(alreadyErr.message);
  if (already && !dryRun) return { ...base, reason: "already_sent" };

  // Every query is error-checked and throws to the per-tree catch.
  // Reading `data` alone would be quietly catastrophic: a failed
  // profiles read yields an empty opt-out map and everyone who
  // unsubscribed gets mailed anyway.
  const { data: memberRows, error: memberErr } = await svc
    .from("memberships")
    .select("user_id, role")
    .eq("tree_id", treeId);
  if (memberErr) throw new Error(memberErr.message);
  const members = (memberRows ?? []) as Array<{ user_id: string; role: string }>;
  // Counted over everyone, not over the addressed roles: a family of
  // five that has narrowed the story to its owner is still a family.
  if (members.length < MIN_MEMBERS) return { ...base, reason: "solo_tree" };

  // Who the tree addresses, checked here rather than after generation —
  // a tree whose audience is empty must not pay for a story. (The
  // opt-out check below is the same idea one step later: it needs the
  // profiles read, this one does not.)
  const addressed = members.filter((m) =>
    roles.includes(m.role as TreeRoleName)
  );
  if (addressed.length === 0) return { ...base, reason: "no_recipients" };

  // Who has been written about lately, so this one rotates away from
  // them. Read before the payload — it is the cheaper query and it can
  // change which person the (deterministic) pick lands on.
  const { data: recentRows, error: recentErr } = await svc
    .from("story_runs")
    .select("person_id")
    .eq("tree_id", treeId)
    .order("period_end", { ascending: false })
    .limit(ROTATION_LOOKBACK);
  if (recentErr) throw new Error(recentErr.message);
  const recentIds = ((recentRows ?? []) as Array<{ person_id: string | null }>)
    .map((r) => r.person_id)
    .filter((v): v is string => !!v);

  const { data: rawPayload, error: payloadErr } = await svc.rpc(
    "get_tree_payload_slim",
    { p_tree_id: treeId, p_include_hidden: false }
  );
  if (payloadErr) throw new Error(payloadErr.message);
  const payload: TreePayload = normalizeTreePayload(
    rawPayload as Parameters<typeof normalizeTreePayload>[0]
  );
  if (payload.persons.length === 0) return { ...base, reason: "empty_tree" };

  const protagonist = selectProtagonist(
    payload,
    treeId,
    until.toISOString(),
    recentIds
  );
  // No ledger row on purpose: a tree that gains its first dated ancestor
  // next month should get a story then, not be marked as handled now.
  if (!protagonist) return { ...base, reason: "no_subject" };

  const indexes = buildIndexes(payload);
  const dossier = await assembleDossier(svc, treeId, protagonist, indexes);
  if (dossierIsThin(dossier)) {
    return { ...base, subject: protagonist.name, reason: "too_little_known" };
  }

  // Recipients before generation — a tree where everyone has opted out
  // shouldn't pay for a story nobody receives.
  const { data: profileRows, error: profileErr } = await svc
    .from("profiles")
    .select("id, locale, story_opt_out")
    .in(
      "id",
      addressed.map((m) => m.user_id)
    );
  if (profileErr) throw new Error(profileErr.message);
  const profiles = new Map(
    ((profileRows ?? []) as Array<{
      id: string;
      locale: string;
      story_opt_out: boolean;
    }>).map((p) => [p.id, p])
  );

  const recipients: Recipient[] = [];
  let skipped = 0;
  for (const member of addressed) {
    const profile = profiles.get(member.user_id);
    if (profile?.story_opt_out) {
      skipped += 1;
      continue;
    }
    // profiles has no email column by design (0026): auth.users is the
    // only source, and it's one admin call per member. N is a family.
    const { data: authUser, error: authErr } = await svc.auth.admin.getUserById(
      member.user_id
    );
    // A blip here would silently cost this member their story while the
    // ledger row below says the tree was done. Fail the tree instead.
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
    });
  }

  if (recipients.length === 0) {
    return { ...base, subject: protagonist.name, skipped, reason: "nobody_to_mail" };
  }

  // One generation per locale actually present — at most two, and in
  // practice one. Writing the same story twice in two languages is
  // cheaper and better than translating a Dutch story into English.
  const locales = [...new Set(recipients.map((r) => r.locale))];
  const stories = new Map<Locale, GeneratedStory>();
  for (const locale of locales) {
    const story = await generateStory(dossier, locale, tree.name);
    if (story) stories.set(locale, story);
  }
  if (stories.size === 0) {
    // Declined or unparseable. No ledger row — the period stays open, and
    // a later dispatch gets another attempt at the same subject.
    logger.warn({ treeId }, "weekly-story: no story produced");
    return { ...base, subject: protagonist.name, skipped, reason: "no_story" };
  }

  const mailable = recipients.filter((r) => stories.has(r.locale));
  skipped += recipients.length - mailable.length;

  // The ledger row is the lock, and it goes in BEFORE anything is sent.
  // Losing a period to a crash between the insert and the first send is
  // the better failure: a duplicate is the one mistake a reader notices
  // and resents.
  let runId: string | null = null;
  if (!dryRun) {
    const { data: inserted, error: runErr } = await svc
      .from("story_runs")
      .upsert(
        {
          tree_id: treeId,
          period_start: since.toISOString(),
          period_end: until.toISOString(),
          person_id: protagonist.id,
        },
        { onConflict: "tree_id,period_end", ignoreDuplicates: true }
      )
      .select("id");
    if (runErr) throw new Error(runErr.message);
    if (!inserted || inserted.length === 0) {
      return { ...base, subject: protagonist.name, reason: "already_sent" };
    }
    runId = (inserted[0] as { id: string }).id;
  }

  let sent = 0;
  for (const recipient of mailable) {
    const story = stories.get(recipient.locale)!;
    const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string>) =>
      translate(recipient.locale, key, vars);

    const ctaUrl = `${origin}/t/${treeId}`;
    const unsubscribeUrl = unsubUrl(origin, recipient.userId, "story");
    const element = (
      <StoryEmail
        appName={APP_NAME[recipient.locale]}
        preheader={t("storyPreheader")}
        kicker={t("storyKicker")}
        title={story.title}
        about={t("storyAbout", { name: subjectLine(protagonist.name, dossier) })}
        paragraphs={story.paragraphs}
        aiLabel={t("storyAiLabel")}
        disclaimer={t("storyDisclaimer")}
        cta={t("storyCta")}
        ctaUrl={ctaUrl}
        unsubscribeLabel={t("storyUnsubscribe")}
        unsubscribeUrl={unsubscribeUrl}
        footer={t("storyFooter", { tree: tree.name })}
        lang={recipient.locale}
      />
    );
    const html = await render(element);
    const text = await render(element, { plainText: true });

    if (dryRun) {
      onSample(html);
      skipped += 1;
      continue;
    }

    // sendEmail never throws — a provider outage returns {sent:false}
    // and this loop keeps going for everyone else.
    const result = await sendEmail({
      to: recipient.email,
      subject: t("storySubject", { tree: tree.name, title: story.title }),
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
      logger.warn({ treeId, reason: result.reason }, "weekly-story: send skipped");
    }
    if (SEND_SPACING_MS > 0) {
      await new Promise((resolve) => setTimeout(resolve, SEND_SPACING_MS));
    }
  }

  if (runId) {
    await svc
      .from("story_runs")
      .update({ sent_count: sent, skipped_count: skipped })
      .eq("id", runId);
  }

  return {
    treeId,
    treeName: tree.name,
    subject: protagonist.name,
    sent,
    skipped,
  };
}

/** "Willem de Groot (1841–1907)", degrading gracefully as dates run out. */
function subjectLine(
  name: string,
  dossier: { subject: { birth: string | null; death: string | null } }
): string {
  const born = dossier.subject.birth?.slice(0, 4) ?? "";
  const died = dossier.subject.death?.slice(0, 4) ?? "";
  if (!born && !died) return name;
  return `${name} (${born}–${died})`;
}
