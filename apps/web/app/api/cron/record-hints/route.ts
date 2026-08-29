import { NextResponse, type NextRequest } from "next/server";
import { serviceSupabase } from "@/lib/supabase/service";
import { cronSecretOk } from "@/lib/digest/cron-auth";
import { fetchTreeAiSettings } from "@/lib/records/ai-settings";
import { externalIdOf, matchRecords } from "@/lib/records/providers/openarch-client";
import type { FetchFailure } from "@/lib/records/providers/types";
import {
  buildHintSummary,
  composeMatchName,
  floodGuard,
  scoreHint,
  type HintCandidate,
} from "@/lib/records/hints";
import logger from "@/lib/logger";

// Vondsten's nightly scan — the background half of Feature B (0059's
// on-demand search is the other half). Dispatched daily from GitHub
// Actions, same shape as weekly-digest: a shared-secret curl, because
// Vercel cron isn't on this plan and this route can neither wait for nor
// be woken by a browser session.
//
// AI-free by design. Nothing here calls a model — match.json is keyless,
// deterministic, and (verified live building this) tells the app exactly
// which archive records mention a name and birth year, at zero token
// cost. The scoring in lib/records/hints.ts is arithmetic over what that
// endpoint already answered.
//
// Privacy is enforced twice, redundantly on purpose: the SQL candidate
// function (list_hint_scan_candidates, 0067) already filters to
// alive = false / not hidden / not placeholder / has a birth year, and
// composeMatchName + the birth year are the ONLY two facts that ever
// leave this route for openarch.nl. A hint's summary (what gets stored)
// never contains a third party's name — that only exists once a human
// accepts the hint and its record is hydrated, under their own session.
//
// Idempotency has two independent layers, not one: record_hints' unique
// constraint (person_id, provider, external_id) means the same record
// found twice is a no-op upsert forever — including after a dismiss,
// which is the whole point of that constraint. record_hint_scans is a
// SEPARATE, coarser layer: a 30-day cursor so a person isn't re-asked
// about every single night. Losing the scan stamp to a crash costs one
// extra scan next run; losing the hints' uniqueness would resurrect a
// dismissed hint, which must never happen — hence two different
// mechanisms for two different failure costs.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Same margin the digest cron leaves itself, for the same reason: a run
 *  killed by the platform mid-loop never gets to stamp what it finished. */
const DEADLINE_MS = 270_000;

/** Total match.json calls this run may make, across every tree. At the
 *  pacing below, 400 × ~430ms ≈ 190s — comfortably under the deadline. */
const MAX_PERSONS_PER_RUN = 400;
/** One very large tree must not starve every other tree in the same run;
 *  a tree beyond this ramps at 150/night until its backlog clears. */
const MAX_PERSONS_PER_TREE = 150;
/** Hints kept per person per run. A flooded common name can return
 *  thousands of match.json docs — this is what stops one person's
 *  ancestor from filling the whole inbox. */
const MAX_HINTS_PER_PERSON = 25;
/** Between match.json calls. openarch.nl's own limit is 4 req/s; this
 *  paces at ~2.8, leaving room for the on-demand search route to share
 *  the same IP without either one starving the other. */
const PACING_MS = 350;
/** Consecutive match.json failures before the run gives up entirely — a
 *  sign the endpoint itself is down, not that one person's search failed.
 *  Every person left unscanned is simply a candidate again tomorrow. */
const MAX_CONSECUTIVE_FAILURES = 3;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Candidate {
  person_id: string;
  name: string;
  first_name: string;
  surname: string;
  birth_year: number | null;
  birth_place: string | null;
  death_place: string | null;
}

interface TreeResult {
  treeId: string;
  scanned: number;
  hints: number;
  reason?: string;
  /**
   * Present only when a call to openarch actually failed this run. This
   * is the whole reason the previous two weeks of silent circuit-breaker
   * trips were invisible: the route said "circuit_breaker" and nothing
   * else, so there was no way to tell a DNS failure from a connect
   * timeout from a real throttle without a log drain this app doesn't
   * have. The response body is what GitHub Actions retains for 90 days,
   * so this is what makes the NEXT failure diagnose itself.
   */
  failures?: { code: string; count: number }[];
}

export async function GET(req: NextRequest) {
  const expected = process.env.CRON_SECRET;
  if (!expected) {
    logger.error("record-hints: CRON_SECRET is not set");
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

  let svc: ReturnType<typeof serviceSupabase>;
  try {
    svc = serviceSupabase();
  } catch (err) {
    logger.error({ err }, "record-hints: no service-role client");
    return NextResponse.json({ ok: false, error: "not_configured" }, { status: 500 });
  }

  let query = svc.from("trees").select("id").order("created_at");
  if (onlyTree) query = query.eq("id", onlyTree);
  const { data: treeRows, error: treesErr } = await query;
  if (treesErr) {
    logger.error({ err: treesErr }, "record-hints: tree scan failed");
    return NextResponse.json({ ok: false, error: "query_failed" }, { status: 500 });
  }
  const trees = (treeRows ?? []) as Array<{ id: string }>;

  const deadline = Date.now() + DEADLINE_MS;
  const results: TreeResult[] = [];
  let personsThisRun = 0;
  let consecutiveFailures = 0;
  let aborted = false;
  let lastCallAt = 0;

  for (const tree of trees) {
    if (aborted) {
      results.push({ treeId: tree.id, scanned: 0, hints: 0, reason: "circuit_breaker" });
      continue;
    }
    if (Date.now() > deadline) {
      results.push({ treeId: tree.id, scanned: 0, hints: 0, reason: "out_of_time" });
      continue;
    }
    if (!dryRun && personsThisRun >= MAX_PERSONS_PER_RUN) {
      results.push({ treeId: tree.id, scanned: 0, hints: 0, reason: "run_cap_reached" });
      continue;
    }

    let settings;
    try {
      settings = await fetchTreeAiSettings(svc, tree.id);
    } catch (err) {
      logger.error({ err, treeId: tree.id }, "record-hints: settings read failed");
      results.push({ treeId: tree.id, scanned: 0, hints: 0, reason: "error" });
      continue;
    }
    if (!settings.hintsEnabled || !settings.enabledProviders.includes("openarch")) {
      results.push({ treeId: tree.id, scanned: 0, hints: 0, reason: "disabled" });
      continue;
    }

    const treeBudget = Math.min(
      MAX_PERSONS_PER_TREE,
      Math.max(MAX_PERSONS_PER_RUN - personsThisRun, 0)
    );
    if (treeBudget === 0) {
      results.push({ treeId: tree.id, scanned: 0, hints: 0, reason: "run_cap_reached" });
      continue;
    }

    const { data: candidateRows, error: candErr } = await svc.rpc(
      "list_hint_scan_candidates",
      { p_tree_id: tree.id, p_limit: treeBudget }
    );
    if (candErr) {
      logger.error({ err: candErr, treeId: tree.id }, "record-hints: candidate lookup failed");
      results.push({ treeId: tree.id, scanned: 0, hints: 0, reason: "error" });
      continue;
    }
    const candidates = ((candidateRows ?? []) as Candidate[]).filter(
      (c) => c.birth_year !== null
    );
    if (candidates.length === 0) {
      results.push({ treeId: tree.id, scanned: 0, hints: 0, reason: "no_candidates" });
      continue;
    }

    let scanned = 0;
    let hintsWritten = 0;
    // Tallied by code (e.g. "UND_ERR_CONNECT_TIMEOUT", "503"), not by
    // call, so a run that fails the same way 150 times reports one line
    // instead of flooding the response.
    const failureCounts = new Map<string, number>();

    for (const candidate of candidates) {
      if (dryRun) {
        scanned += 1;
        continue;
      }
      if (Date.now() > deadline) break;
      if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
        aborted = true;
        break;
      }

      const wait = PACING_MS - (Date.now() - lastCallAt);
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      lastCallAt = Date.now();

      // birth_year is filtered non-null above; the cast matches.
      const birthYear = candidate.birth_year as number;
      const hintCandidate: HintCandidate = {
        name: candidate.name,
        firstName: candidate.first_name,
        surname: candidate.surname,
        birthPlace: candidate.birth_place,
        deathPlace: candidate.death_place,
      };
      const matchName = composeMatchName(hintCandidate);
      const callStarted = Date.now();
      // An object property, not a bare `let`: TS's control-flow analysis
      // narrows a `let` that's only ever assigned inside a callback back
      // to its initial `null` at every read site in the outer scope (it
      // can't see the callback ran), which turned the ternary below into
      // an unreachable-`never` branch. A property on a holder object
      // isn't narrowed the same way.
      const lastFailure: { value: FetchFailure | null } = { value: null };
      const docs = await matchRecords(
        { name: matchName, birthyear: birthYear },
        (failure) => {
          lastFailure.value = failure;
        }
      );
      const callMs = Date.now() - callStarted;
      personsThisRun += 1;
      scanned += 1;

      if (docs === null) {
        consecutiveFailures += 1;
        const key = lastFailure.value
          ? `${lastFailure.value.kind}:${lastFailure.value.code}`
          : "unknown";
        failureCounts.set(key, (failureCounts.get(key) ?? 0) + 1);
        logger.warn(
          {
            treeId: tree.id,
            personId: candidate.person_id,
            callMs,
            consecutiveFailures,
            failure: lastFailure.value,
          },
          "record-hints: match.json call failed"
        );
        // Not stamped: an unreachable index tonight is not this person
        // "checked and clear" — they stay a candidate for tomorrow.
        continue;
      }
      consecutiveFailures = 0;

      const scored = docs
        .map((doc) => ({
          doc,
          score: floodGuard(docs.length, doc, hintCandidate, scoreHint(doc, hintCandidate)),
        }))
        .sort((a, b) => b.score - a.score)
        .slice(0, MAX_HINTS_PER_PERSON);

      if (scored.length > 0) {
        const rows = scored.map(({ doc, score }) => {
          const externalId = externalIdOf(doc.archiveCode, doc.identifier);
          return {
            tree_id: tree.id,
            person_id: candidate.person_id,
            provider: "openarch",
            external_id: externalId,
            url: doc.url || `https://www.openarchieven.nl/${externalId}`,
            summary: buildHintSummary(doc, matchName, birthYear),
            score,
          };
        });
        // ignoreDuplicates is the tombstone guard: a dismissed hint's
        // row already satisfies (person_id, provider, external_id), so
        // this upsert can never resurrect it — it just no-ops on that row
        // and writes whichever of the batch are genuinely new.
        const { error: upsertErr } = await svc.from("record_hints").upsert(rows, {
          onConflict: "person_id,provider,external_id",
          ignoreDuplicates: true,
        });
        if (upsertErr) {
          logger.error(
            { err: upsertErr, treeId: tree.id, personId: candidate.person_id },
            "record-hints: upsert failed"
          );
        } else {
          hintsWritten += scored.length;
        }
      }

      // Stamped AFTER the call, unconditionally on success — zero hits
      // is a real, useful answer, not a reason to ask again sooner.
      const { error: stampErr } = await svc.from("record_hint_scans").upsert(
        {
          person_id: candidate.person_id,
          tree_id: tree.id,
          scanned_at: new Date().toISOString(),
          hits_found: docs.length,
        },
        { onConflict: "person_id" }
      );
      if (stampErr) {
        logger.error(
          { err: stampErr, treeId: tree.id, personId: candidate.person_id },
          "record-hints: scan stamp failed"
        );
      }
    }

    results.push({
      treeId: tree.id,
      scanned,
      hints: hintsWritten,
      reason: dryRun ? "dry_run" : aborted ? "circuit_breaker" : undefined,
      failures:
        failureCounts.size > 0
          ? Array.from(failureCounts, ([code, count]) => ({ code, count }))
          : undefined,
    });
  }

  return NextResponse.json({
    ok: true,
    dryRun,
    aborted,
    personsScanned: personsThisRun,
    trees: results,
  });
}
