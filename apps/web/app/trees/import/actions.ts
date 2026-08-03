"use server";

import { revalidatePath } from "next/cache";
import { parseHzbBuffer, looksLikeHzb } from "@familytree/hzb-parser";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { serviceSupabase } from "@/lib/supabase/service";
import { seedTreeFromParse, type SeedReport } from "@/lib/import/seed";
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

/**
 * The parser is synchronous, so a timeout can't interrupt it mid-run —
 * but running it in a macrotask lets the race reject and free the request
 * path even while the doomed parse finishes in the background.
 */
function parseWithTimeout(buf: Buffer): Promise<ReturnType<typeof parseHzbBuffer>> {
  return Promise.race([
    new Promise<ReturnType<typeof parseHzbBuffer>>((resolve, reject) => {
      setTimeout(() => {
        try {
          resolve(parseHzbBuffer(buf));
        } catch (err) {
          reject(err);
        }
      }, 0);
    }),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("hzb parse timed out")), PARSE_TIMEOUT_MS)
    ),
  ]);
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
async function recordImportInChangeLog(
  svc: ReturnType<typeof serviceSupabase>,
  treeId: string,
  userId: string,
  report: SeedReport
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
