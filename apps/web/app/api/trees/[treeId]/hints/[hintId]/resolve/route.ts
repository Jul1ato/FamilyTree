import { NextResponse, type NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureFreshSession } from "@/lib/supabase/ensure-session";
import { rejectCrossSite } from "@/lib/api/csrf";
import { hintResolveRateLimit } from "@/lib/ratelimit";
import { fetchRawPayload } from "@/lib/tree/fetch";
import { buildIndexes } from "@/lib/tree/indexes";
import type { TreePerson } from "@/lib/tree/types";
import { extractionToPlan, pinnedRefFor } from "@/lib/records/to-plan";
import { openarchProvider } from "@/lib/records/providers/openarch";
import {
  hydrateWithRetry,
  recallHydrated,
  rememberHydrated,
  type HydratedRecord,
} from "@/lib/records/hydrate-cache";
import logger from "@/lib/logger";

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
      .select("id, person_id, provider, external_id, url, status")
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

  // The full-tree payload and the external show.json call share no
  // inputs either — the hint row above already has everything hydrate()
  // needs. Running them together is the difference between this route's
  // latency being "the slower of two multi-second legs" instead of
  // their sum. hydrate() now fires slightly before the visibility/
  // deceased re-check below, which only matters for a hint whose person
  // has since been hidden or un-recorded-as-deceased — a rare race, and
  // the only thing that leaves this function on that path is the
  // archive's own external_id, nothing about the tree.
  //
  // The hydrate leg itself is cached and retried (hydrate-cache.ts): an
  // archive record never changes, so the second open of the same find
  // skips openarch entirely, and a first open that comes back empty gets
  // one more try before the reviewer is told it failed. Both matter
  // because openarch answers `null` for a rate-limit and a timeout alike.
  const hydrateOnce = (): Promise<HydratedRecord | null> =>
    openarchProvider.hydrate!({
      provider: "openarch",
      externalId: hint.external_id,
      title: "",
      eventType: "",
      dateRaw: "",
      place: "",
      url: hint.url,
      snippet: "",
      record: null,
    });

  let payload;
  let hydrated: HydratedRecord | null;
  let fromCache = false;
  try {
    [payload, hydrated] = await Promise.all([
      fetchRawPayload(db as unknown as SupabaseClient, treeId, false),
      recallHydrated(hint.external_id).then((cached) => {
        if (cached) {
          fromCache = true;
          return cached;
        }
        return hydrateWithRetry(hydrateOnce);
      }),
    ]);
  } catch (err) {
    logger.error({ err, treeId }, "hints/resolve: payload fetch failed");
    return NextResponse.json({ ok: false, error: "query_failed" }, { status: 500 });
  }
  const indexes = buildIndexes(payload);

  // Not in the payload means gone or hidden — the same "no" the enrich
  // route's identical check answers, for the same reason.
  const target = indexes.personById.get(hint.person_id);
  if (!target) {
    return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  }
  if (!deceased(target)) {
    return NextResponse.json({ ok: false, error: "living_person" }, { status: 400 });
  }

  if (!hydrated) {
    return NextResponse.json({ ok: false, error: "provider_unavailable" }, { status: 502 });
  }
  // Only ever cache a success: an empty answer is exactly the transient
  // failure this cache exists to stop repeating, and storing it would
  // pin that failure in place for a month. Fire-and-forget — the
  // reviewer waits for their plan, not for our bookkeeping.
  if (!fromCache) {
    void rememberHydrated(hint.external_id, hydrated);
  }

  const plan = extractionToPlan({
    record: hydrated.record,
    provenance: {
      kind: "provider",
      provider: "openarch",
      url: hint.url,
      externalId: hint.external_id,
    },
    persons: payload.persons,
    pinned: pinnedRefFor(hydrated.record, target),
    archiveScan: hydrated.archiveScan,
  });

  return NextResponse.json({ ok: true, plan });
}
