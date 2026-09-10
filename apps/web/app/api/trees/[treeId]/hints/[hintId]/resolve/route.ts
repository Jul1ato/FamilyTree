import { after, NextResponse, type NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureFreshSession } from "@/lib/supabase/ensure-session";
import { rejectCrossSite } from "@/lib/api/csrf";
import { hintResolveRateLimit } from "@/lib/ratelimit";
import { fetchReviewPersons } from "@/lib/records/review-persons";
import { factsForPerson } from "@/lib/records/facts";
import { resolveHydration } from "@/lib/records/resolve-hydration";
import type { TreePerson } from "@/lib/tree/types";
import { extractionToPlan, pinnedRefFor } from "@/lib/records/to-plan";
import { rememberHydrated } from "@/lib/records/hydrate-cache";
import logger from "@/lib/logger";
import { serviceSupabase } from "@/lib/supabase/service";

// Turning one accepted-for-review hint into the same ReviewPlan the
// on-demand search already produces — no AI anywhere on this path.
// hint.external_id is what the nightly scan already found; this route's
// only job is the one show.json call the scan itself never makes (see
// hints.ts's module comment: match.json is a hint primitive, not enough
// to review), then the same code path Feature B already runs a record
// through.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Deceased only. `alive === true` and `alive === null` both mean no —
 *  same rule the enrich route enforces, re-checked here because a hint
 *  can sit unreviewed for weeks and the person's recorded state may have
 *  changed since the night it was found. */
function deceased(p: TreePerson | undefined): p is TreePerson {
  return !!p && p.alive === false && !p.isPlaceholder;
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ treeId: string; hintId: string }> }
) {
  const started = performance.now();
  let stageStart = started;
  const timing = (stage: string) => {
    const now = performance.now();
    logger.info({ stage, durationMs: Math.round(now - stageStart) }, "hints/resolve timing");
    stageStart = now;
  };
  const crossSite = rejectCrossSite(req);
  if (crossSite) return crossSite;

  const { treeId, hintId } = await params;
  if (!UUID_RE.test(treeId) || !UUID_RE.test(hintId)) {
    return NextResponse.json({ ok: false, error: "bad_request" }, { status: 400 });
  }

  const db = await createSupabaseServerClient();
  await ensureFreshSession(db as unknown as SupabaseClient);
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }

  const { success } = await hintResolveRateLimit.limit(user.id);
  if (!success) {
    return NextResponse.json(
      { ok: false, error: "rate_limited" },
      { status: 429, headers: { "Retry-After": "60" } }
    );
  }

  // Membership and the hint row share no inputs — read together instead
  // of one after the other.
  const [
    { data: membership, error: memberErr },
    { data: hint, error: hintErr },
  ] = await Promise.all([
    db
      .from("memberships")
      .select("role")
      .eq("tree_id", treeId)
      .eq("user_id", user.id)
      .maybeSingle(),
    db
      .from("record_hints")
      .select("id, person_id, provider, external_id, url, status, summary")
      .eq("id", hintId)
      .eq("tree_id", treeId)
      .maybeSingle(),
  ]);
  if (memberErr) {
    logger.error({ err: memberErr, treeId }, "hints/resolve: membership lookup failed");
    return NextResponse.json({ ok: false, error: "query_failed" }, { status: 500 });
  }
  const role = (membership as { role?: string } | null)?.role;
  if (role !== "owner" && role !== "admin" && role !== "editor") {
    return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
  }
  if (hintErr) {
    logger.error({ err: hintErr, treeId, hintId }, "hints/resolve: hint lookup failed");
    return NextResponse.json({ ok: false, error: "query_failed" }, { status: 500 });
  }
  if (!hint || hint.provider !== "openarch") {
    return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  }
  // Only hints still waiting on a human can be opened. The client used
  // to enforce this by only ever offering Review for a row in the inbox
  // list (which holds nothing but status='new'); now that the workspace
  // resolves a hint id straight from a drawer badge or a ?hintId= link
  // without consulting that list first, the rule has to live here. It
  // matters because decideHint applies its status change unconditionally:
  // re-reviewing an already-accepted find would cite the same record
  // twice, and re-reviewing a dismissed one would resurrect it outside
  // the deliberate Restore path.
  if (hint.status !== "new") {
    return NextResponse.json({ ok: false, error: "hint_decided" }, { status: 409 });
  }

  timing("authorization");
  let persons;
  let result;
  try {
    [persons, result] = await Promise.all([
      fetchReviewPersons(db as unknown as SupabaseClient, treeId).then(value => {
        logger.info({ durationMs: Math.round(performance.now() - stageStart) }, "hints/resolve persons");
        return value;
      }),
      resolveHydration(hint.external_id),
    ]);
  } catch (err) {
    logger.error({ err, treeId }, "hints/resolve failed");
    return NextResponse.json({ ok: false, error: "query_failed", url: hint.url }, { status: 500 });
  }
  timing("load");
  const target = persons.find(person => person.id === hint.person_id);
  if (!target) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  if (!deceased(target)) return NextResponse.json({ ok: false, error: "living_person" }, { status: 400 });
  if ("error" in result) return NextResponse.json({ ok: false, error: result.error, url: hint.url }, { status: result.error === "not_found" ? 404 : 502 });
  const hydrated = result.value;
  if (!result.cached) after(() => rememberHydrated(hint.external_id, hydrated));

  const plan = extractionToPlan({
    record: hydrated.record,
    provenance: {
      kind: "provider",
      provider: "openarch",
      url: hint.url,
      externalId: hint.external_id,
    },
    persons,
    pinned: pinnedRefFor(hydrated.record, target),
    archiveScan: hydrated.archiveScan,
  });

  timing("plan");
  const extractedFacts = factsForPerson(plan, hint.person_id);
  if (extractedFacts) after(async () => {
    const { error } = await serviceSupabase().from("record_hints").update({ summary: { ...hint.summary, extractedFacts } })
      .eq("id", hintId).eq("tree_id", treeId).eq("status", "new");
    if (error) logger.warn({ err: error, hintId }, "hints/resolve facts save failed");
  });
  return NextResponse.json({ ok: true, plan }, { headers: { "Server-Timing": `resolve;dur=${Math.round(performance.now() - started)}` } });
}
