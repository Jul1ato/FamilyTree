"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  CreatePersonSchema,
  CreateSourceSchema,
  TreeAiSettingsSchema,
} from "@/lib/validation/schemas";
import { recordScanUploadRateLimit } from "@/lib/ratelimit";
import { normalizeProviders } from "@/lib/records/ai-settings";
import { requireVerifiedUser } from "@/lib/supabase/session-user";
import type { CreatedPerson } from "@/app/t/[treeId]/tree/[personId]/actions";
import { insertStandalonePerson } from "@/lib/db/standalone-person";
import { serviceSupabase } from "@/lib/supabase/service";
import type { HintSummary } from "@/lib/records/hints";
import logger from "@/lib/logger";

// The three writes the record features need that the app didn't already
// have. Everything else an applied record does — creating a person,
// linking them, adding a life event, patching fields — goes through the
// drawer's own actions, unchanged.
//
// All three use the CALLER'S client. Not one line of this feature writes
// with the service role: an AI-originated change that bypassed RLS would
// be a change nobody's permissions authorised and nobody's history
// records, which is the exact opposite of what the review flow is for.

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SCAN_BUCKET = "record-scans";
/** Vercel rejects a request body over 4.5 MB before the action ever runs. */
const SCAN_MAX_BYTES = 4 * 1024 * 1024;
const SCAN_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

// ─── 1. Upload a scan ──────────────────────────────────────────────────

export type UploadRecordScanResult =
  | { ok: true; scanId: string; storagePath: string }
  | {
      ok: false;
      error: "validation" | "forbidden" | "rate_limited" | "unknown";
      message: string;
    };

export async function uploadRecordScan(
  treeId: string,
  formData: FormData
): Promise<UploadRecordScanResult> {
  // treeId is interpolated into the storage key, and a non-uuid would
  // make the storage policy evaluate 'foo'::uuid and raise 22P02 — a 500
  // carrying a raw Postgres error rather than an answer.
  if (!UUID_RE.test(treeId)) {
    return { ok: false, error: "validation", message: "Invalid tree id." };
  }

  const file = formData.get("file") as File | null;
  if (!file || file.size === 0) {
    return { ok: false, error: "validation", message: "No file provided." };
  }
  if (file.size > SCAN_MAX_BYTES) {
    return {
      ok: false,
      error: "validation",
      message: "That image is too large (max 4 MB after compression).",
    };
  }
  if (!(SCAN_MIME_TYPES as readonly string[]).includes(file.type)) {
    return {
      ok: false,
      error: "validation",
      message: "Only JPEG, PNG, or WebP images are allowed.",
    };
  }

  const db = (await createSupabaseServerClient()) as unknown as SupabaseClient;
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) {
    return { ok: false, error: "forbidden", message: "You must be signed in." };
  }

  const { success } = await recordScanUploadRateLimit.limit(user.id);
  if (!success) {
    return {
      ok: false,
      error: "rate_limited",
      message: "That's a lot of scans in one hour. Try again later.",
    };
  }

  const ext =
    file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
  // Timestamp for rough chronology in a bucket listing, random suffix so
  // two uploads inside the same millisecond can't collide on the unique
  // index and lose one of the two files.
  const storagePath = `${treeId}/scan-${Date.now()}-${crypto
    .randomUUID()
    .slice(0, 8)}.${ext}`;

  const bytes = await file.arrayBuffer();
  const { error: uploadErr } = await db.storage
    .from(SCAN_BUCKET)
    .upload(storagePath, bytes, { contentType: file.type, upsert: false });
  if (uploadErr) {
    if ((uploadErr as { statusCode?: string }).statusCode === "403") {
      return {
        ok: false,
        error: "forbidden",
        message: "You don't have permission to add records to this tree.",
      };
    }
    logger.error({ err: uploadErr, treeId }, "uploadRecordScan storage failed");
    return { ok: false, error: "unknown", message: uploadErr.message };
  }

  const { data: inserted, error: insertErr } = await db
    .from("record_scans")
    .insert({
      tree_id: treeId,
      uploaded_by: user.id,
      storage_path: storagePath,
      mime_type: file.type,
    })
    .select("id")
    .single();

  if (insertErr) {
    // The bytes are already up. Without this the bucket collects files
    // nothing references and nothing can reach — invisible, but billed.
    // A failed cleanup is logged: an orphan with no log line is one
    // nobody can ever go looking for.
    const { error: cleanupErr } = await db.storage
      .from(SCAN_BUCKET)
      .remove([storagePath]);
    if (cleanupErr) {
      logger.error(
        { err: cleanupErr, treeId, storagePath },
        "uploadRecordScan rollback left an orphaned object"
      );
    }
    if (insertErr.code === "42501") {
      return {
        ok: false,
        error: "forbidden",
        message: "You don't have permission to add records to this tree.",
      };
    }
    logger.error({ err: insertErr, treeId }, "uploadRecordScan insert failed");
    return { ok: false, error: "unknown", message: insertErr.message };
  }

  return {
    ok: true,
    scanId: (inserted as { id: string }).id,
    storagePath,
  };
}

// ─── 2. Write the citation ─────────────────────────────────────────────
//
// The first interactive write to `sources` — until now the table was
// filled only by the .hzb and GEDCOM importers. Two things follow from
// that and are worth stating rather than discovering later:
//
//   * `source_id` (the integer Haza source number) stays NULL. The unique
//     constraint is (tree_id, source_id) and Postgres treats NULLs as
//     distinct, so any number of interactive sources coexist with the
//     imported ones.
//
//   * `sources` is outside change_log (the 0047 decision). Adding a
//     citation is therefore NOT undoable from the history feed, while the
//     person / relation / event writes beside it are. The apply summary
//     says so; this comment is here so nobody "fixes" the asymmetry by
//     removing the sentence instead of the cause.

export type CreateSourceResult =
  | { ok: true; sourceId: string; citedPersons: number }
  | {
      ok: false;
      error: "validation" | "forbidden" | "unknown";
      message: string;
    };

export async function createSourceWithCitations(
  treeId: string,
  input: unknown
): Promise<CreateSourceResult> {
  const parsed = CreateSourceSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "validation",
      message: parsed.error.issues[0].message,
    };
  }
  const { title, citation, url, scanId, personIds } = parsed.data;

  const db = (await createSupabaseServerClient()) as unknown as SupabaseClient;

  const { data: source, error: sourceErr } = await db
    .from("sources")
    .insert({
      tree_id: treeId,
      title: title.trim(),
      citation: citation.trim(),
      url: url.trim(),
    })
    .select("id")
    .single();

  if (sourceErr) {
    if (sourceErr.code === "42501") {
      return {
        ok: false,
        error: "forbidden",
        message: "You don't have permission to add sources to this tree.",
      };
    }
    logger.error({ err: sourceErr, treeId }, "createSourceWithCitations insert failed");
    return { ok: false, error: "unknown", message: sourceErr.message };
  }

  const sourceId = (source as { id: string }).id;

  // person_sources' write policy joins through persons.tree_id, so an id
  // from another tree simply fails the check rather than creating a
  // cross-tree citation. Duplicates are ignored: the primary key is
  // (person_id, source_id), and applying a plan twice should be a no-op
  // rather than an error about a citation that is already correct.
  const { error: citeErr } = await db
    .from("person_sources")
    .upsert(
      [...new Set(personIds)].map((personId) => ({
        person_id: personId,
        source_id: sourceId,
        note: "",
      })),
      { onConflict: "person_id,source_id", ignoreDuplicates: true }
    );

  if (citeErr) {
    // The source row survives on purpose. It carries the archive
    // reference the reviewer typed, and deleting it here to "clean up"
    // would throw that away over a failure that is very likely one bad
    // person id among ten.
    logger.error(
      { err: citeErr, treeId, sourceId },
      "createSourceWithCitations could not write the citations"
    );
    return {
      ok: false,
      error: citeErr.code === "42501" ? "forbidden" : "unknown",
      message:
        "The source was saved but could not be linked to the people on it.",
    };
  }

  if (scanId) {
    // Stamping the scan is what makes it undeletable from here on — the
    // delete policy refuses any row with a source_id. Failure is logged
    // and not fatal: the citation is written, and an unstamped scan is a
    // scan somebody can still delete, not data that is lost.
    const { error: stampErr } = await db
      .from("record_scans")
      .update({ source_id: sourceId, applied_at: new Date().toISOString() })
      .eq("id", scanId)
      .eq("tree_id", treeId);
    if (stampErr) {
      logger.error(
        { err: stampErr, treeId, scanId, sourceId },
        "createSourceWithCitations could not stamp the scan"
      );
    }
  }

  return { ok: true, sourceId, citedPersons: new Set(personIds).size };
}

// ─── 3. A person with nobody to attach them to ─────────────────────────
//
// createPersonAndLink always writes an edge, because everywhere else in
// the app a new person arrives from somebody's drawer. A record does not
// work that way: a witness on a marriage certificate is a real person
// with a real name and no relationship to anybody in the tree, and the
// alternative to this action is either inventing an edge or dropping the
// person.
//
// Same insert shape as createPersonAndLink minus the link, so the
// change_log trigger logs it identically and Trash can restore it.

export type CreateStandalonePersonResult =
  | { ok: true; person: CreatedPerson }
  | {
      ok: false;
      error: "validation" | "forbidden" | "unknown";
      message: string;
    };

export async function createStandalonePerson(
  treeId: string,
  newPerson: { name: string; gender: "M" | "V" | "X" }
): Promise<CreateStandalonePersonResult> {
  const parsed = CreatePersonSchema.safeParse(newPerson);
  if (!parsed.success) {
    return {
      ok: false,
      error: "validation",
      message: parsed.error.issues[0].message,
    };
  }
  const name = newPerson.name.trim();
  if (!name) {
    return { ok: false, error: "validation", message: "Name is required." };
  }

  const db = await createSupabaseServerClient();
  const result = await insertStandalonePerson(db, treeId, newPerson);
  if (!result.ok) return result;

  revalidateTag(`dashboard:${treeId}`);
  return result;
}

// ─── 4. Save the tree's AI settings ────────────────────────────────────
//
// Relocated verbatim from the now-deleted settings/ai page: the AI mode
// popup on the chat composer is the only settings surface left, and it
// lives in this tree's records surface rather than a page of its own. One
// row per tree in tree_ai_settings (0059), written through the CALLER'S
// client rather than the service role — the table's insert/update
// policies are can_manage_privacy, so the database is the enforcement and
// the check below only exists to produce a sentence instead of a
// PostgREST error code.
//
// No MFA step-up, in line with the email settings: everything here is
// visible in the popup, reversible from the same popup, and the most
// consequential value ('auto') still writes only through each reviewer's
// own session, under their own RLS, into their own change_log rows.

const FORBIDDEN =
  "Only an admin (beheerder) or the tree owner can change the AI settings.";

export type SaveAiSettingsResult =
  | { ok: true }
  | { ok: false; error: "forbidden" | "invalid" | "unknown"; message: string };

export async function saveAiSettings(
  treeId: string,
  input: unknown
): Promise<SaveAiSettingsResult> {
  const parsed = TreeAiSettingsSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "invalid", message: "Those settings aren't valid." };
  }

  const { db, user } = await requireVerifiedUser();
  if (!user) {
    return { ok: false, error: "forbidden", message: "You must be signed in." };
  }

  // Gated on the membership row, not on the healed owner used elsewhere:
  // can_manage_privacy reads memberships and nothing else, and promising
  // something the database then refuses is a worse answer than this one.
  const { data: membership } = await db
    .from("memberships")
    .select("role")
    .eq("tree_id", treeId)
    .eq("user_id", user.id)
    .maybeSingle();
  const role = (membership as { role?: string } | null)?.role;
  if (role !== "owner" && role !== "admin") {
    return { ok: false, error: "forbidden", message: FORBIDDEN };
  }

  // Deduplicated and put in a fixed order. Unlike the email audiences an
  // empty array is legitimate here — "search nothing outside this tree"
  // is a real answer, and the only way to say it.
  const providers = normalizeProviders(parsed.data.enabledProviders);

  const { error } = await db.from("tree_ai_settings").upsert(
    {
      tree_id: treeId,
      apply_mode: parsed.data.applyMode,
      enabled_providers: providers,
      hints_enabled: parsed.data.hintsEnabled,
      reunion_enabled: parsed.data.reunionEnabled,
      reunion_voice: parsed.data.reunionVoice,
      reunion_face: parsed.data.reunionFace,
      colorize_enabled: parsed.data.colorizeEnabled,
    },
    { onConflict: "tree_id" }
  );
  if (error) {
    logger.error({ err: error, treeId }, "ai settings: save failed");
    return { ok: false, error: "unknown", message: "Could not save. Try again." };
  }

  revalidatePath(`/t/${treeId}/records`);
  revalidateTag(`ai-settings:${treeId}`);
  return { ok: true };
}

// ─── 5. Decide a Vondsten find ──────────────────────────────────────────
//
// record_hints has no insert/delete policy for `authenticated` — only its
// update policy applies here, and the write goes through with the
// CALLER'S client for the same reason every other write in this file
// does: RLS (can_write_tree) and the column grant (status, decided_at,
// decided_by, source_id — 0067) are the actual boundary, not this
// function. The `.select(...)` after the update is what tells "forbidden"
// apart from a hint that simply doesn't exist for this tree: either way
// Postgres returns zero rows rather than an error, and both read as "you
// may not decide this" from here — the wider column list (added for
// round 2) is what recordHintDecisionInChangeLog below needs to write a
// history row without a second round trip.

export type DecideHintResult =
  | { ok: true }
  | { ok: false; error: "validation" | "forbidden" | "unknown"; message: string };

export async function decideHint(
  treeId: string,
  hintId: string,
  decision: "accepted" | "dismissed",
  sourceId?: string | null
): Promise<DecideHintResult> {
  if (!UUID_RE.test(treeId) || !UUID_RE.test(hintId)) {
    return { ok: false, error: "validation", message: "Invalid id." };
  }
  if (decision !== "accepted" && decision !== "dismissed") {
    return { ok: false, error: "validation", message: "Invalid decision." };
  }

  const db = (await createSupabaseServerClient()) as unknown as SupabaseClient;
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) {
    return { ok: false, error: "forbidden", message: "You must be signed in." };
  }

  const { data, error } = await db
    .from("record_hints")
    .update({
      status: decision,
      decided_at: new Date().toISOString(),
      decided_by: user.id,
      ...(decision === "accepted" && sourceId ? { source_id: sourceId } : {}),
    })
    .eq("id", hintId)
    .eq("tree_id", treeId)
    .select("id, person_id, summary, url");

  if (error) {
    logger.error({ err: error, treeId, hintId }, "decideHint: update failed");
    return { ok: false, error: "unknown", message: "Could not save. Try again." };
  }
  if (!data || data.length === 0) {
    return {
      ok: false,
      error: "forbidden",
      message: "You don't have permission to decide on finds for this tree.",
    };
  }

  const hintRow = data[0] as { person_id: string; summary: HintSummary; url: string };
  await recordHintDecisionInChangeLog(treeId, user.id, hintId, decision, hintRow);

  revalidatePath(`/t/${treeId}/records`);
  return { ok: true };
}

// ─── 6. Restore a dismissed find ─────────────────────────────────────────
//
// The missing undo from the first round: Dismiss was a one-way door with
// no way back short of waiting for the archive to resurface the same
// record, which the unique-key tombstone (0067) specifically prevents.
//
// The status guard in the update itself — not just the caller's
// decision — is what makes an accepted hint non-restorable through this
// action: reversing an accept would mean silently detaching the source
// citation and the applied tree facts it already produced, which is a
// bigger and different operation than "put this back in my inbox".
// decided_at/decided_by are nulled so the row reads as a fresh 'new' hint
// again; source_id is untouched (there is none to touch — accept is the
// only path that sets it) and found_at is untouched, so the nightly
// cron's dedup upsert still can't resurrect it a second time.

export async function restoreHint(
  treeId: string,
  hintId: string
): Promise<DecideHintResult> {
  if (!UUID_RE.test(treeId) || !UUID_RE.test(hintId)) {
    return { ok: false, error: "validation", message: "Invalid id." };
  }

  const db = (await createSupabaseServerClient()) as unknown as SupabaseClient;
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) {
    return { ok: false, error: "forbidden", message: "You must be signed in." };
  }

  const { data, error } = await db
    .from("record_hints")
    .update({ status: "new", decided_at: null, decided_by: null })
    .eq("id", hintId)
    .eq("tree_id", treeId)
    .eq("status", "dismissed")
    .select("id, person_id, summary, url");

  if (error) {
    logger.error({ err: error, treeId, hintId }, "restoreHint: update failed");
    return { ok: false, error: "unknown", message: "Could not save. Try again." };
  }
  if (!data || data.length === 0) {
    return {
      ok: false,
      error: "forbidden",
      message: "That find can no longer be restored.",
    };
  }

  const hintRow = data[0] as { person_id: string; summary: HintSummary; url: string };
  await recordHintDecisionInChangeLog(treeId, user.id, hintId, "restored", hintRow);

  revalidatePath(`/t/${treeId}/records`);
  return { ok: true };
}

// ─── Best-effort history row for a hint decision ─────────────────────────
//
// change_log (0047) has RLS enabled with zero policies and every grant
// revoked from authenticated/anon — the trigger that fills it runs as
// the table owner, and every other write into it from application code
// goes through the service role for the same reason
// (recordImportInChangeLog, trees/import/actions.ts). decideHint and
// restoreHint above already made the real decision under the caller's
// own RLS by the time this runs; this only writes the sentence that
// describes it, and a failure here must never undo or fail the decision
// itself — hence try/catch and a warn, not a thrown error.
async function recordHintDecisionInChangeLog(
  treeId: string,
  userId: string,
  hintId: string,
  decision: "accepted" | "dismissed" | "restored",
  hint: { person_id: string; summary: HintSummary; url: string }
): Promise<void> {
  try {
    const svc = serviceSupabase();
    const [{ data: profile }, { data: person }] = await Promise.all([
      svc.from("profiles").select("display_name").eq("id", userId).maybeSingle(),
      svc.from("persons").select("name, hidden").eq("id", hint.person_id).maybeSingle(),
    ]);

    const personRow = person as { name?: string; hidden?: boolean } | null;
    // Fails closed, same as the 0047 trigger: a person this read
    // couldn't resolve (deleted between the decision and this write) is
    // treated as hidden rather than shown to everyone's feed.
    const personHidden = personRow ? !!personRow.hidden : true;

    const { eventtype, eventplace, sourcetype, archive } = hint.summary ?? {};
    const changes: Record<string, unknown> = { decision };
    if (eventtype) changes.eventtype = eventtype;
    if (eventplace) changes.eventplace = eventplace;
    if (sourcetype) changes.sourcetype = sourcetype;
    if (archive) changes.archive = archive;
    if (hint.url) changes.url = hint.url;

    const { error } = await svc.from("change_log").insert({
      tree_id: treeId,
      actor_id: userId,
      actor_name: profile?.display_name || null,
      entity_type: "record_hint",
      entity_id: hintId,
      person_id: hint.person_id,
      person_name: personRow?.name || null,
      person_hidden: personHidden,
      entity_label: eventtype || sourcetype || null,
      action: "update",
      changes,
    });
    if (error) {
      logger.warn(
        { err: error, treeId, hintId },
        "change_log record_hint row insert failed"
      );
    }
  } catch (err) {
    logger.warn({ err, treeId, hintId }, "change_log record_hint row write threw");
  }
}
