"use server";

import { revalidatePath } from "next/cache";
import { parseHzbBuffer, looksLikeHzb } from "@familytree/hzb-parser";
import { looksLikeGedcom, parseGedcomBuffer, type GedcomDomain } from "@familytree/gedcom";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { serviceSupabase } from "@/lib/supabase/service";
import { seedTreeFromParse, type SeedReport } from "@/lib/import/seed";
import {
  seedTreeFromGedcom,
  verifyCounts,
  type GedcomSeedReport,
} from "@/lib/import/gedcom-seed";
import { countIntendedRows, TOTAL_ROW_CAP } from "@/lib/import/gedcom-rows";
import { TreeImportSchema } from "@/lib/validation/schemas";
import { importRateLimit } from "@/lib/ratelimit";
import logger from "@/lib/logger";

// Server action that accepts a .hzb upload + new tree name. Parses the
// file in-process, creates a new tree owned by the current user, then
// batch-upserts persons + relations via the service-role client (same
// path the CLI importer uses — bypasses RLS so the bulk insert runs
// fast).
//
// We use the user's auth client only to:
//   1. Identify who they are (auth.uid()).
//   2. Create the `trees` row under their ownership — the `trees_ensure
//      _owner_membership` trigger then grants them the owner membership
//      automatically, so subsequent reads through RLS work.
// The bulk insert itself uses service_role because otherwise each row
// triggers a membership check and the import grows into minutes.

export type CreateFromHzbResult =
  | { ok: true; treeId: string; report: SeedReport; elapsedMs: number }
  | { ok: false; error: "auth" | "validation" | "parse" | "unknown"; message: string };

const MAX_BYTES = 15 * 1024 * 1024; // 15 MB — a bit more than the demo file

// Hard ceiling on parse time. A crafted file that makes the parser
// pathological must not pin the serverless function for its whole
// timeout budget. The real 6MB backup parses in ~2s, so 30s is generous.
const PARSE_TIMEOUT_MS = 30_000;

// Self-imposed deadline, well inside page.tsx's `maxDuration = 60`.
//
// Without this the platform kills the function mid-seed and leaves a
// half-built tree with a `running` job and no cleanup — the one failure
// this flow's "no partial imports" rule cannot tolerate. The ~10s reserve
// between here and the platform ceiling covers one in-flight PostgREST
// call plus the rollback.
const IMPORT_DEADLINE_MS = 50_000;

/** Reserve left for cleanup after the last batch that may be started. */
const CLEANUP_RESERVE_MS = 10_000;

/** Thrown by assertBudget; caught by the same handler as any other failure. */
class ImportBudgetError extends Error {
  constructor(phase: string) {
    super(`import budget exhausted at ${phase}`);
    this.name = "ImportBudgetError";
  }
}

/**
 * A synchronous parser cannot be interrupted mid-run — but running it in a
 * macrotask lets the race reject and free the request path even while the
 * doomed parse finishes in the background.
 */
function runWithTimeout<T>(fn: () => T, ms: number, label: string): Promise<T> {
  return Promise.race([
    new Promise<T>((resolve, reject) => {
      setTimeout(() => {
        try {
          resolve(fn());
        } catch (err) {
          reject(err);
        }
      }, 0);
    }),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`${label} timed out`)), Math.max(ms, 1_000))
    ),
  ]);
}

function parseWithTimeout(buf: Buffer): Promise<ReturnType<typeof parseHzbBuffer>> {
  return runWithTimeout(() => parseHzbBuffer(buf), PARSE_TIMEOUT_MS, "hzb parse");
}

export async function createTreeFromHzb(
  formData: FormData
): Promise<CreateFromHzbResult> {
  const t0 = Date.now();

  const name = String(formData.get("name") ?? "").trim();
  const file = formData.get("file");

  const nameValidation = TreeImportSchema.safeParse({ name });
  if (!nameValidation.success) {
    return { ok: false, error: "validation", message: nameValidation.error.issues[0].message };
  }
  if (!(file instanceof File) || file.size === 0) {
    return { ok: false, error: "validation", message: "Pick a .hzb file to upload." };
  }
  if (file.size > MAX_BYTES) {
    return {
      ok: false,
      error: "validation",
      message: `File is ${(file.size / 1024 / 1024).toFixed(1)} MB — max is ${MAX_BYTES / 1024 / 1024} MB.`,
    };
  }

  // Who is the uploader? The tree gets created under their auth so the
  // owner-membership trigger fires. We go through the SSR client so
  // RLS sees the real user.
  const authed = await createSupabaseServerClient();
  const {
    data: { user },
    error: authErr,
  } = await authed.auth.getUser();
  if (authErr || !user) {
    return { ok: false, error: "auth", message: "You must be signed in." };
  }

  const { success: rlOk } = await importRateLimit.limit(user.id);
  if (!rlOk) {
    return { ok: false, error: "unknown", message: "Import rate limit reached. Try again in an hour." };
  }

  // Parse.
  let parsed;
  try {
    const buf = Buffer.from(await file.arrayBuffer());
    // Structural signature check before handing megabytes to the parser —
    // rejects anything that isn't an HZB backup in microseconds.
    if (!looksLikeHzb(buf)) {
      return {
        ok: false,
        error: "parse",
        message: "That doesn't look like a Haza-Data (.hzb) backup file.",
      };
    }
    parsed = await parseWithTimeout(buf);
  } catch (err) {
    logger.warn({ err }, "hzb parse error");
    return {
      ok: false,
      error: "parse",
      message: "The file could not be parsed. Check that it is a valid .hzb export.",
    };
  }

  // Create the tree. Using the user's client so auth.uid() === owner_id
  // satisfies the trees_insert RLS policy.
  const { data: created, error: treeErr } = await authed
    .from("trees")
    .insert({ name, owner_id: user.id })
    .select("id")
    .single();
  if (treeErr) {
    return { ok: false, error: "unknown", message: treeErr.message };
  }
  const treeId = created!.id as string;

  // Bulk seed via service_role.
  try {
    const svc = serviceSupabase();
    const report = await seedTreeFromParse(svc, treeId, parsed);
    await recordImportInChangeLog(svc, treeId, user.id, report);
    revalidatePath("/trees");
    return { ok: true, treeId, report, elapsedMs: Date.now() - t0 };
  } catch (err) {
    logger.error({ err, treeId }, "import seed failed");
    // Best-effort rollback — remove the empty/partially-filled tree so
    // the user isn't left with a broken entry in their list.
    const svc = serviceSupabase();
    await svc.from("trees").delete().eq("id", treeId);
    return {
      ok: false,
      error: "unknown",
      message: "Import failed. The file may be corrupted or unsupported.",
    };
  }
}

// The change_log trigger (migration 0047) deliberately ignores every
// service-role write, or a 13k-person import would land 13k rows in the
// history feed. That leaves a tree whose history starts out blank with
// no explanation of where the people came from, so write the one row
// the trigger skipped: "Julian imported this tree — 12,892 people".
//
// Best-effort, exactly like recordAuthEvent: an audit row must never be
// the reason a successful import reports failure.
// The report parameter is structural rather than `SeedReport` so both
// importers can use it: the two counts below are all it reads, and the
// GEDCOM report has several fields the HZB one does not.
async function recordImportInChangeLog(
  svc: ReturnType<typeof serviceSupabase>,
  treeId: string,
  userId: string,
  report: { personsInserted: number; relationsInserted: number }
): Promise<void> {
  try {
    const { data: profile } = await svc
      .from("profiles")
      .select("display_name")
      .eq("id", userId)
      .maybeSingle();

    const { error } = await svc.from("change_log").insert({
      tree_id: treeId,
      actor_id: userId,
      actor_name: profile?.display_name || null,
      entity_type: "tree",
      entity_id: treeId,
      action: "import",
      changes: {
        persons: report.personsInserted,
        relations: report.relationsInserted,
      },
    });
    if (error) {
      logger.warn({ err: error, treeId }, "change_log import row insert failed");
    }
  } catch (err) {
    logger.warn({ err, treeId }, "change_log import row write threw");
  }
}

// ─── GEDCOM ───────────────────────────────────────────────────────────
//
// Same shape as the HZB flow, with four things that flow does not have,
// each of them a rule from the design:
//
//   1. A time budget. Checked before the tree row, before the job row,
//      before the upload, before EVERY seed batch and before verification.
//      A serverless kill mid-seed is the failure that leaves a half-built
//      tree, so we stop ourselves first and clean up.
//   2. The original bytes, archived to a private bucket BEFORE seeding
//      starts. A kill during the upload leaves zero data rows; once
//      seeding begins the byte-perfect original is already safe.
//   3. Post-seed count verification against the rows actually SENT.
//   4. A persisted, redacted report. The HZB flow computes a quality
//      report and throws it away; this one keeps it.

export interface GedcomImportStats {
  version: 1;
  format: "gedcom";
  counts: GedcomSeedReport;
  warnings: Array<{ code: string; count: number; samples: unknown[] }>;
  unknownTags: Array<{ tag: string; count: number }>;
  encoding: { declared: string | null; detected: string; gedcomVersion: string | null };
  elapsedMs: number;
  truncated?: true;
}

export type CreateFromGedcomResult =
  | {
      ok: true;
      treeId: string;
      report: GedcomSeedReport;
      stats: GedcomImportStats;
      elapsedMs: number;
    }
  | {
      ok: false;
      error: "auth" | "validation" | "parse" | "timeout" | "unknown";
      message: string;
    };

const BUCKET = "import-files";

// Warning params carry tags, xrefs, line numbers and short snippets —
// never the value of a sensitive tag. The parser enforces that at source;
// these caps are the second line of defence, on size.
const MAX_SAMPLES_PER_CODE = 10;
const MAX_STATS_BYTES = 100_000;

export async function createTreeFromGedcom(
  formData: FormData
): Promise<CreateFromGedcomResult> {
  const t0 = Date.now();
  const deadline = t0 + IMPORT_DEADLINE_MS;
  const assertBudget = (phase: string) => {
    if (Date.now() > deadline) throw new ImportBudgetError(phase);
  };

  const name = String(formData.get("name") ?? "").trim();
  const file = formData.get("file");

  const nameValidation = TreeImportSchema.safeParse({ name });
  if (!nameValidation.success) {
    return { ok: false, error: "validation", message: nameValidation.error.issues[0].message };
  }
  if (!(file instanceof File) || file.size === 0) {
    return { ok: false, error: "validation", message: "Pick a .ged file to upload." };
  }
  if (file.size > MAX_BYTES) {
    return {
      ok: false,
      error: "validation",
      message: `File is ${(file.size / 1024 / 1024).toFixed(1)} MB — max is ${MAX_BYTES / 1024 / 1024} MB.`,
    };
  }

  const authed = await createSupabaseServerClient();
  const {
    data: { user },
    error: authErr,
  } = await authed.auth.getUser();
  if (authErr || !user) {
    return { ok: false, error: "auth", message: "You must be signed in." };
  }

  const { success: rlOk } = await importRateLimit.limit(user.id);
  if (!rlOk) {
    return { ok: false, error: "unknown", message: "Import rate limit reached. Try again in an hour." };
  }

  const svc = serviceSupabase();
  // Best-effort, before anything else: an import attempt is the only thing
  // that ever sweeps a corpse left by a hard platform kill.
  await sweepStaleImports(svc);

  // ── parse ───────────────────────────────────────────────────────────
  //
  // Everything up to here has written nothing, so a parse failure needs no
  // cleanup at all. That is exactly why parsing comes before any insert.
  let bytes: Buffer;
  let domain: GedcomDomain;
  try {
    bytes = Buffer.from(await file.arrayBuffer());
    if (!looksLikeGedcom(bytes)) {
      return {
        ok: false,
        error: "parse",
        message: looksLikeHzb(bytes)
          ? "That looks like a Haza-Data (.hzb) backup, not a GEDCOM file. Upload it as .hzb instead."
          : "That doesn't look like a GEDCOM (.ged) file.",
      };
    }
    domain = await runWithTimeout(
      () => parseGedcomBuffer(bytes),
      Math.min(PARSE_TIMEOUT_MS, deadline - Date.now() - CLEANUP_RESERVE_MS - 15_000),
      "gedcom parse"
    );
  } catch (err) {
    logger.warn({ err }, "gedcom parse error");
    return {
      ok: false,
      error: "parse",
      message: "The file could not be parsed. Check that it is a valid GEDCOM export.",
    };
  }

  // ── pre-seed cap ────────────────────────────────────────────────────
  //
  // Refused before anything is created, so the answer is "nothing
  // happened" rather than "a tree exists, but only part of it". Reported
  // as a validation failure because that is what it is: the file is fine,
  // this route is not the right way to import it.
  const intendedRows = countIntendedRows(domain);
  if (intendedRows > TOTAL_ROW_CAP) {
    return {
      ok: false,
      error: "validation",
      message: `This file would create ${intendedRows.toLocaleString()} rows, over the ${TOTAL_ROW_CAP.toLocaleString()} limit for browser uploads. Use the command-line importer for a tree this size.`,
    };
  }

  // ── create the tree ─────────────────────────────────────────────────
  let treeId: string | null = null;
  let jobId: string | null = null;
  let filePath: string | null = null;

  try {
    assertBudget("tree-insert");
    // The user's own client, so auth.uid() === owner_id satisfies
    // trees_insert and the owner-membership trigger fires.
    const { data: created, error: treeErr } = await authed
      .from("trees")
      .insert({ name, owner_id: user.id })
      .select("id")
      .single();
    if (treeErr || !created) {
      return {
        ok: false,
        error: "unknown",
        message: treeErr?.message ?? "Could not create the tree.",
      };
    }
    treeId = created.id as string;

    assertBudget("job-insert");
    const { data: job, error: jobErr } = await svc
      .from("import_jobs")
      .insert({ tree_id: treeId, created_by: user.id, status: "running" })
      .select("id")
      .single();
    if (jobErr || !job) throw jobErr ?? new Error("import_jobs insert returned no row");
    jobId = job.id as string;

    // ── archive the original bytes, before any data row exists ───────
    assertBudget("archive-upload");
    filePath = `${treeId}/${jobId}.ged`;
    const { error: upErr } = await svc.storage.from(BUCKET).upload(filePath, bytes, {
      contentType: "text/plain",
      upsert: true,
    });
    if (upErr) throw upErr;
    await svc.from("import_jobs").update({ file_path: filePath }).eq("id", jobId);

    // ── seed ─────────────────────────────────────────────────────────
    const report = await seedTreeFromGedcom(svc, treeId, jobId, domain, assertBudget);

    assertBudget("verify");
    const mismatch = await verifyCounts(svc, treeId, report);
    if (mismatch) {
      // Not a warning. If the database does not hold what we sent, the
      // tree is not the file — and a tree that is not the file is worse
      // than no tree at all.
      throw new Error(`count verification failed — ${mismatch}`);
    }

    const stats = buildStats(domain, report, Date.now() - t0);
    await svc
      .from("import_jobs")
      .update({ status: "succeeded", stats, finished_at: new Date().toISOString() })
      .eq("id", jobId);

    await recordImportInChangeLog(svc, treeId, user.id, {
      personsInserted: report.personsInserted,
      relationsInserted: report.relationsInserted,
    });
    revalidatePath("/trees");
    return { ok: true, treeId, report, stats, elapsedMs: Date.now() - t0 };
  } catch (err) {
    const timedOut = err instanceof ImportBudgetError;
    logger.error({ err, treeId, jobId, timedOut }, "gedcom import failed");
    await rollbackImport(svc, treeId, jobId, filePath, err);
    return timedOut
      ? {
          ok: false,
          error: "timeout",
          message:
            "The import ran out of time and was rolled back — nothing was saved. Try a smaller file, or use the command-line importer.",
        }
      : {
          ok: false,
          error: "unknown",
          message: "Import failed and was rolled back — nothing was saved.",
        };
  }
}

/**
 * Undo everything, in the order that leaves the least behind if a step of
 * the rollback itself fails.
 *
 * Deleting the tree cascades to persons, relations, life_events, sources,
 * the import job and its import_records — so the job's error message dies
 * with it. That is accepted: the pino log carries the error, and a
 * forensic row pointing at a tree that no longer exists helps nobody.
 */
async function rollbackImport(
  svc: ReturnType<typeof serviceSupabase>,
  treeId: string | null,
  jobId: string | null,
  filePath: string | null,
  cause: unknown
): Promise<void> {
  if (jobId) {
    // First, so that even a failed tree delete leaves a job which no
    // longer claims to be running — otherwise the janitor's "a running
    // row is a corpse" reasoning would sweep a tree that still exists.
    const { error } = await svc
      .from("import_jobs")
      .update({
        status: "failed",
        error: String(cause instanceof Error ? cause.message : cause).slice(0, 500),
        finished_at: new Date().toISOString(),
      })
      .eq("id", jobId);
    if (error) logger.warn({ err: error, jobId }, "could not mark import job failed");
  }
  if (filePath) {
    const { error } = await svc.storage.from(BUCKET).remove([filePath]);
    if (error) logger.warn({ err: error, filePath }, "could not remove archived import file");
  }
  if (treeId) {
    const { error } = await svc.from("trees").delete().eq("id", treeId);
    if (error) logger.error({ err: error, treeId }, "ROLLBACK FAILED — partial tree left behind");
  }
}

/**
 * Sweep imports that a hard platform kill left mid-flight.
 *
 * Sound because a web import cannot legitimately outlive `maxDuration`,
 * and the CLI importer never writes `import_jobs` at all — so a `running`
 * row older than fifteen minutes is a corpse, not work in progress.
 *
 * Deliberately not a cron: an import attempt is the only moment this
 * matters, and the residual — a corpse lingers until the next attempt —
 * is documented in the runbook.
 */
export async function sweepStaleImports(
  svc: ReturnType<typeof serviceSupabase>
): Promise<number> {
  try {
    const cutoff = new Date(Date.now() - 15 * 60 * 1000).toISOString();
    const { data, error } = await svc
      .from("import_jobs")
      .select("id, tree_id, file_path")
      .eq("status", "running")
      .lt("created_at", cutoff)
      .limit(3);
    if (error || !data?.length) return 0;

    for (const job of data) {
      logger.warn({ jobId: job.id, treeId: job.tree_id }, "sweeping stale import");
      if (job.file_path) {
        await svc.storage.from(BUCKET).remove([job.file_path as string]);
      }
      await svc.from("trees").delete().eq("id", job.tree_id as string);
    }
    return data.length;
  } catch (err) {
    // Never the reason a fresh import fails.
    logger.warn({ err }, "stale import sweep threw");
    return 0;
  }
}

/**
 * The persisted report.
 *
 * `import_jobs.stats` is member-readable (import_jobs_select), so this is
 * built to be safe there: warning params carry tags, xrefs, line numbers
 * and short snippets, never the value of a sensitive tag. Full fidelity
 * lives in the bucket and in import_records, both service-role only.
 *
 * Members can already read every mapped fact through table RLS, and the
 * tree is brand new, so a redacted warning list leaks nothing.
 */
function buildStats(
  domain: GedcomDomain,
  report: GedcomSeedReport,
  elapsedMs: number
): GedcomImportStats {
  const byCode = new Map<string, { count: number; samples: unknown[] }>();
  for (const w of domain.warnings) {
    const entry = byCode.get(w.code) ?? { count: 0, samples: [] };
    entry.count++;
    if (entry.samples.length < MAX_SAMPLES_PER_CODE) {
      entry.samples.push({ line: w.line, ...w.params });
    }
    byCode.set(w.code, entry);
  }

  const stats: GedcomImportStats = {
    version: 1,
    format: "gedcom",
    counts: report,
    warnings: Array.from(byCode, ([code, v]) => ({ code, ...v })).sort(
      (a, b) => b.count - a.count
    ),
    unknownTags: Object.entries(domain.unknownTags)
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 50),
    encoding: {
      declared: domain.header.charsetDeclared,
      detected: domain.header.charsetDetected,
      gedcomVersion: domain.header.version,
    },
    elapsedMs,
  };

  // A pathological file can produce an enormous sample set. Truncate
  // rather than write a megabyte of jsonb into a row every member reads.
  if (JSON.stringify(stats).length > MAX_STATS_BYTES) {
    stats.warnings = stats.warnings.map((w) => ({ ...w, samples: w.samples.slice(0, 2) }));
    stats.truncated = true;
    if (JSON.stringify(stats).length > MAX_STATS_BYTES) {
      stats.warnings = stats.warnings.slice(0, 40).map((w) => ({ ...w, samples: [] }));
    }
  }
  return stats;
}
