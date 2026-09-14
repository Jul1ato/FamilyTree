"use server";
import { explainedMutation } from "@/lib/collaboration/mutation";
import { ExplanationSchema, type Explanation } from "@/lib/collaboration/types";


import { revalidateTag } from "next/cache";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { splitFullName } from "@/lib/names";
import {
  PersonEditsSchema,
  CreatePersonSchema,
  LifeEventEditsSchema,
  RelationEndedSchema,
  RelationDetailsSchema,
  MedicalConditionEditsSchema,
  PersonPhotoEditsSchema,
  MedicalDocumentEditsSchema,
  type MedicalCategory,
  type RelationDetails,
} from "@/lib/validation/schemas";
import { photoUploadRateLimit, medicalDocUploadRateLimit } from "@/lib/ratelimit";
import {
  resolvePlace,
  resolveOrCreatePlace,
  type PlaceResolution,
} from "@/lib/db/place-resolver";
import logger from "@/lib/logger";
import type { SupabaseClient } from "@supabase/supabase-js";

// Tag invalidation policy:
//   - `tree:{id}` (tree payload RPC): NOT invalidated on person mutations.
//     Next.js auto-refreshes the current route after any server action,
//     and busting this tag would force the expensive payload RPC to
//     re-run, causing a visible flicker. Staleness is masked by the
//     client's IDB + /api/trees/[id]/payload revalidation path, which
//     bypasses unstable_cache and always fetches ground truth.
//   - `dashboard:{id}` (persons/relations/placeholders counts + sample):
//     IS invalidated by person/relation mutations to keep counts fresh.
//   - `trash:{id}` (deletion_audit count, used by the header badge):
//     IS invalidated by soft-delete / restore below. The query is tiny
//     and doesn't cause flicker, and without invalidation the badge
//     would read stale for up to the cache TTL.

// Server action to update a single person. RLS enforces that only
// members with role=owner|editor can write. The compare-and-set on
// updated_at protects against lost updates when two tabs edit the same
// person concurrently.

export interface PersonEdits {
  name: string;
  firstName: string;
  middleName: string;
  surname: string;
  nickname: string;
  gender: "M" | "V" | "X";
  birthDateRaw: string;
  deathDateRaw: string;
  birthPlace: string;
  deathPlace: string;
  alive: boolean | null;
  notes: string;
  isPlaceholder: boolean;
  // Present only when the caller has admin/owner role and the form
  // rendered the privacy toggle. Server-side we verify permission
  // again before including it in the UPDATE — editor forms never even
  // set this field, so it's optional on the wire.
  hidden?: boolean;
}

// A place that could not be resolved stops the save, because the columns
// it feeds have no text fallback. How to describe that depends on why:
// 42501 is RLS saying this member may not write to the tree, which is a
// permission answer and not a fault. Anything else is a real failure, and
// the database's own wording ("new row violates row-level security policy
// for table \"places\"") is not something to put in front of a family
// historian — it goes to the log instead.
function placeSaveRefusal(
  failure: { message: string; code?: string },
  treeId: string
): { ok: false; error: "forbidden" | "unknown"; message: string } {
  if (failure.code === "42501") {
    return {
      ok: false,
      error: "forbidden",
      message: "You don't have permission to edit this tree.",
    };
  }
  logger.error({ err: failure.message, code: failure.code, treeId }, "place resolution failed");
  return {
    ok: false,
    error: "unknown",
    message: "The place could not be saved, so nothing was changed. Please try again.",
  };
}

export type UpdatePersonResult =
  | { ok: true; updatedAt: string; discussionId?: string }
  | { ok: false; error: "conflict" | "validation" | "forbidden" | "unknown"; message: string };

export async function updatePerson(
  treeId: string,
  personId: string,
  expectedUpdatedAt: string,
  edits: PersonEdits,
  explanation?: Explanation
): Promise<UpdatePersonResult> {
  const parsed = PersonEditsSchema.safeParse(edits);
  if (!parsed.success) {
    return { ok: false, error: "validation", message: parsed.error.issues[0].message };
  }
  if (!edits.isPlaceholder && !edits.name.trim()) {
    return { ok: false, error: "validation", message: "Name is required for non-placeholder persons." };
  }

  const db = await createSupabaseServerClient();

  // Re-read database permissions before resolving places or attempting a write.
  // A viewer can SELECT the person, so a zero-row RLS UPDATE must not be
  // mistaken for a concurrent edit just because the person remains visible.
  const { data: canWrite, error: permissionError } = await db.rpc("can_write_tree", { t: treeId });
  if (permissionError || canWrite !== true) {
    return { ok: false, error: "forbidden", message: "You don't have permission to edit this tree." };
  }

  // A death date always means deceased. Force alive=false even if the
  // client sent Living/Unknown — DB trigger enforces the same rule.
  const deathDateRaw = edits.deathDateRaw.trim() || null;
  const alive = deathDateRaw ? false : edits.alive;

  const [birthPlace, deathPlace] = await Promise.all([
    resolveOrCreatePlace(db, treeId, edits.birthPlace),
    resolveOrCreatePlace(db, treeId, edits.deathPlace),
  ]);
  // persons has no place_text column, so writing null here would not
  // record "no place" — it would delete the one on file. Refuse the whole
  // save instead and let the drawer report it.
  const placeFailure = !birthPlace.ok ? birthPlace : !deathPlace.ok ? deathPlace : null;
  if (placeFailure) {
    return placeSaveRefusal(placeFailure, treeId);
  }
  const birthPlaceId = birthPlace.ok ? birthPlace.placeId : null;
  const deathPlaceId = deathPlace.ok ? deathPlace.placeId : null;

  // Build the update payload. `hidden` only flows through when the
  // caller is owner/admin on this tree — an editor who POSTs hidden=true
  // has the field silently dropped here. Defense-in-depth: a BEFORE
  // UPDATE trigger on persons also raises if hidden changes without
  // can_manage_privacy, so a direct DB write can't bypass this.
  const updatePayload: Record<string, unknown> = {
    name: edits.name.trim(),
    first_name: edits.firstName.trim(),
    middle_name: edits.middleName.trim(),
    surname: edits.surname.trim(),
    nickname: edits.nickname.trim(),
    gender: edits.gender,
    birth_date_raw: edits.birthDateRaw.trim() || null,
    death_date_raw: deathDateRaw,
    birth_place_id: birthPlaceId,
    death_place_id: deathPlaceId,
    alive,
    notes: edits.notes,
    is_placeholder: edits.isPlaceholder,
  };
  if (edits.hidden !== undefined) {
    const { data: canManage } = await (db as unknown as {
      rpc: (
        fn: string,
        args: Record<string, unknown>
      ) => Promise<{ data: unknown; error: unknown }>;
    }).rpc("can_manage_privacy", { t: treeId });
    if (canManage === true) {
      updatePayload.hidden = edits.hidden;
    }
  }

  // The RLS write policy requires the caller to be owner/admin/editor.
  // An unauthorized user's update silently affects 0 rows — we
  // distinguish that from a genuine conflict by re-fetching after.
  const explained = explanation ? await explainedMutation(db, treeId, "person.update", {id:personId,expectedUpdatedAt,patch:updatePayload}, explanation) : null;
  const plainResult = explained ? null : await db
    .from("persons")
    .update(updatePayload)
    .eq("id", personId)
    .eq("tree_id", treeId)
    .eq("updated_at", expectedUpdatedAt)
    .select("id, updated_at")
    .maybeSingle();
  const updated = explained ? explained.data?.[0] : plainResult?.data;
  const error = explained ? explained.error : plainResult?.error;

  if (error) {
    logger.error({ err: error, treeId, personId }, "updatePerson failed");
    return { ok: false, error: "unknown", message: error.message };
  }

  if (!updated) {
    // Either the row changed under us (conflict) or the user lacks
    // write permission (RLS filtered the row from the UPDATE). Decide
    // which by checking if the row exists at all for this user.
    const { data: exists } = await db
      .from("persons")
      .select("updated_at")
      .eq("id", personId)
      .eq("tree_id", treeId)
      .maybeSingle();
    if (!exists) {
      return {
        ok: false,
        error: "forbidden",
        message: "You don't have permission to edit this person.",
      };
    }
    return {
      ok: false,
      error: "conflict",
      message: "Someone else saved changes while you were editing. Reload to see the latest version.",
    };
  }

  return { ok: true, updatedAt: updated.updated_at as string, ...(explained?.discussionId ? {discussionId:explained.discussionId}: {}) };
}

// ─── Bulk hide ────────────────────────────────────────────────────────
//
// Used by the "Hide this person and their family" drawer action. The
// client computes the family set locally (see lib/tree/hide-family.ts)
// and posts the ids here. The BEFORE UPDATE trigger on persons
// enforces can_manage_privacy() per row, so a forged editor call fails
// at the DB. Defense in depth: we also short-circuit on the helper
// directly so we can return a friendly message instead of a 500.

export type BulkHideResult =
  | { ok: true; count: number }
  | {
      ok: false;
      error: "forbidden" | "validation" | "unknown";
      message: string;
    };

export async function bulkHidePersons(
  treeId: string,
  personIds: string[]
): Promise<BulkHideResult> {
  if (!Array.isArray(personIds) || personIds.length === 0) {
    return { ok: true, count: 0 };
  }
  // Guard against ballooning — the family-compute helper caps at the
  // connected component anyway, but a bad call shouldn't be able to
  // wipe an entire tree in one request.
  if (personIds.length > 5000) {
    return {
      ok: false,
      error: "validation",
      message: "Too many persons selected.",
    };
  }

  const db = await createSupabaseServerClient();

  const { data: canManage } = await (db as unknown as {
    rpc: (
      fn: string,
      args: Record<string, unknown>
    ) => Promise<{ data: unknown; error: unknown }>;
  }).rpc("can_manage_privacy", { t: treeId });
  if (canManage !== true) {
    return {
      ok: false,
      error: "forbidden",
      message: "Only owners and admins can hide persons.",
    };
  }

  const { error, count } = await db
    .from("persons")
    .update({ hidden: true }, { count: "exact" })
    .eq("tree_id", treeId)
    .in("id", personIds)
    .eq("hidden", false);

  if (error) {
    if (error.code === "42501") {
      return {
        ok: false,
        error: "forbidden",
        message: "Only owners and admins can hide persons.",
      };
    }
    logger.error({ err: error, treeId }, "bulkHidePersons failed");
    return { ok: false, error: "unknown", message: error.message };
  }

  return { ok: true, count: count ?? 0 };
}

// ─── Delete a person ──────────────────────────────────────────────────
//
// Removes a person from a tree. The relations table has `ON DELETE
// CASCADE` on both person1_id and person2_id (see 0001_init.sql), so
// every edge touching this person disappears too. RLS enforces that
// only owners/editors of the tree can delete.

export type DeletePersonResult =
  | { ok: true; discussionId?: string }
  | { ok: false; error: "forbidden" | "not_found" | "unknown"; message: string };

export async function deletePerson(
  treeId: string,
  personId: string,
  explanation?: Explanation
): Promise<DeletePersonResult> {
  const db = await createSupabaseServerClient();
  if (explanation) {
    if (!ExplanationSchema.safeParse(explanation).success) return {ok:false,error:"unknown",message:"Invalid explanation"};
    const {data:receipt,error:receiptError} = await db.rpc("collaboration_api",{p_tree:treeId,p_action:"receipt",p_data:{operationId:explanation.operationId}});
    if(receiptError) return {ok:false,error:"unknown",message:"Could not verify the previous operation. Please try again."};
    if(receipt && receipt.rows?.some((row:{id:string})=>row.id===personId)) return {ok:true,discussionId:receipt.discussionId};
  }

  // Snapshot first — the relations table cascades, so once we fire the
  // persons DELETE we lose the edges forever. Save them to the audit
  // table so a restore can reconstitute everything. RLS guarantees we
  // only read rows from trees the caller is a member of.
  const [
    { data: personRow, error: pErr },
    { data: relationRows, error: rErr },
    { data: photoRows, error: phErr },
    { data: modelRows, error: mdErr },
  ] = await Promise.all([
    db
      .from("persons")
      .select("*")
      .eq("id", personId)
      .eq("tree_id", treeId)
      .maybeSingle(),
    db
      .from("relations")
      .select("*")
      .eq("tree_id", treeId)
      .or(`person1_id.eq.${personId},person2_id.eq.${personId}`),
    // Photos cascade too, and unlike relations they leave 5 MB objects
    // behind in the bucket. Snapshot them so restore can reconnect the
    // rows to the files, which are never deleted by a soft delete.
    db
      .from("person_photos")
      .select("*")
      .eq("tree_id", treeId)
      .eq("person_id", personId),
    // The 3D head (0078) cascades like photos do, and like them leaves
    // its artifact behind in a bucket a soft delete never touches.
    db
      .from("person_models")
      .select("*")
      .eq("tree_id", treeId)
      .eq("person_id", personId),
  ]);
  if (pErr) return { ok: false, error: "unknown", message: pErr.message };
  if (rErr) return { ok: false, error: "unknown", message: rErr.message };
  if (phErr) return { ok: false, error: "unknown", message: phErr.message };
  if (mdErr) return { ok: false, error: "unknown", message: mdErr.message };
  if (!personRow) {
    return {
      ok: false,
      error: "not_found",
      message: "Person no longer exists (or you can't see it).",
    };
  }

  // .select().single() so the medical snapshot below has an audit id to
  // hang off. Safe to read back: deletion_audit's select policy is
  // member-wide (0004:40-45), so every caller who may insert may also see
  // the row they just wrote.
  const { data: auditInserted, error: auditErr } = await db
    .from("deletion_audit")
    .insert({
      ...(explanation ? {id:explanation.operationId}: {}),
      tree_id: treeId,
      original_person_id: personId,
      person_name: personRow.name ?? "",
      person_snapshot: personRow,
      relations_snapshot: relationRows ?? [],
      photos_snapshot: photoRows ?? [],
      models_snapshot: modelRows ?? [],
    })
    .select("id")
    .single();
  if (auditErr) {
    if(explanation && auditErr.code === "23505") {
      const {data:receipt}=await db.rpc("collaboration_api",{p_tree:treeId,p_action:"receipt",p_data:{operationId:explanation.operationId}});
      if(receipt?.rows?.some((row:{id:string})=>row.id===personId)) return {ok:true,discussionId:receipt.discussionId};
      return {ok:false,error:"unknown",message:"This deletion is still being confirmed. Refresh before trying again."};
    }
    // Refuse to delete if we can't snapshot — better to fail than to
    // silently lose the ability to restore. RLS denial becomes 42501.
    if (auditErr.code === "42501") {
      return {
        ok: false,
        error: "forbidden",
        message: "You don't have permission to delete from this tree.",
      };
    }
    return {
      ok: false,
      error: "unknown",
      message: `Could not snapshot before delete: ${auditErr.message}`,
    };
  }

  // Medical rows cascade with the person exactly like relations and
  // photos do, and until now nothing snapshotted them: a soft delete
  // silently destroyed every condition and, from 0049, stranded every
  // encrypted document in the bucket. They go into a SIDE table rather
  // than a column on deletion_audit, because that table is readable by
  // any member of the tree — a conditions snapshot there would publish
  // deleted people's diagnoses to every viewer.
  //
  // Service role on both halves, and deliberately so: the caller may be
  // an editor, who can delete a person but cannot read (or write) their
  // medical data. Authorization is not being skipped — the persons
  // delete below is still the caller's own, under their own RLS. This
  // only lets the app take a snapshot on their behalf.
  const auditId = (auditInserted as { id: string }).id;
  // Service role, not the caller's client: 0035 restricts deletion_audit
  // DELETE to the tree OWNER, so an editor rolling back their own
  // half-finished delete would silently remove zero rows and leave a
  // trash entry offering to "restore" a person who was never deleted.
  const rollbackAudit = async () => {
    const { serviceSupabase } = await import("@/lib/supabase/service");
    const { error } = await serviceSupabase()
      .from("deletion_audit")
      .delete()
      .eq("id", auditId);
    if (error) {
      logger.error(
        { err: error, treeId, personId, auditId },
        "deletePerson could not roll back its audit row"
      );
    }
  };
  //
  // Everything from here to the persons delete is wrapped: serviceSupabase()
  // THROWS synchronously when SUPABASE_SERVICE_ROLE_KEY is unset, and an
  // uncaught throw at this point rejects the action with the audit row
  // already written — a trash entry offering to restore a person who is
  // still in the tree.
  try {
    const { serviceSupabase } = await import("@/lib/supabase/service");
    const svc = serviceSupabase();
    const [
      { data: conditionRows, error: cErr },
      { data: documentRows, error: dErr },
    ] = await Promise.all([
      svc
        .from("medical_conditions")
        .select("*")
        .eq("tree_id", treeId)
        .eq("person_id", personId),
      svc
        .from("medical_documents")
        .select("*")
        .eq("tree_id", treeId)
        .eq("person_id", personId),
    ]);
    if (cErr || dErr) {
      await rollbackAudit();
      logger.error(
        { err: cErr ?? dErr, treeId, personId },
        "deletePerson could not read medical rows for the snapshot"
      );
      return {
        ok: false,
        error: "unknown",
        message: "Could not snapshot medical records before delete.",
      };
    }
    // Only write a side row when there is something to preserve — an
    // empty snapshot is a row that says nothing and still has to be read
    // by every purge and every trash operation for the rest of time.
    if ((conditionRows ?? []).length > 0 || (documentRows ?? []).length > 0) {
      const { error: sideErr } = await svc.from("deletion_audit_medical").insert({
        audit_id: auditId,
        tree_id: treeId,
        conditions_snapshot: conditionRows ?? [],
        documents_snapshot: documentRows ?? [],
      });
      if (sideErr) {
        // Refuse the delete, same stance as the audit insert above: losing
        // the ability to restore is worse than refusing to delete.
        await rollbackAudit();
        logger.error(
          { err: sideErr, treeId, personId },
          "deletePerson could not write the medical snapshot"
        );
        return {
          ok: false,
          error: "unknown",
          message: "Could not snapshot medical records before delete.",
        };
      }
    }
  } catch (err) {
    await rollbackAudit();
    logger.error(
      { err, treeId, personId },
      "deletePerson could not reach the service client for the medical snapshot"
    );
    return {
      ok: false,
      error: "unknown",
      message: "Could not snapshot medical records before delete.",
    };
  }

  // Ask for the deleted row back, not just a count. A count on its own
  // has a silent failure mode: a response that arrives without its
  // Content-Range header, or a connection that dies after the statement
  // has already committed, both surface as `count: null` — which
  // `(count ?? 0) === 0` cannot tell apart from "matched nothing".
  const explainedDelete = explanation ? await explainedMutation(db,treeId,"person.delete",{id:personId},explanation) : null;
  const {data:deletedRows,error,count} = explainedDelete ?? await db.from("persons").delete({count:"exact"}).eq("id",personId).eq("tree_id",treeId).select("id");

  const deleteConfirmed = (deletedRows?.length ?? 0) > 0 || (count ?? 0) > 0;

  if (error || !deleteConfirmed) {
    // Tread carefully: the audit row written above is the ONLY copy of
    // this person, and rolling it back on an unconfirmed delete is
    // exactly how one ends up permanently gone with nothing in the
    // trash. A delete that commits and then fails to *report* lands in
    // this branch, and the old code destroyed the snapshot here on the
    // strength of a failure it never checked.
    //
    // So don't take the failure's word for it — ask whether the person
    // is still there. Only a person we can still SEE justifies dropping
    // their snapshot.
    const { data: survivor, error: recheckErr } = await db
      .from("persons")
      .select("id")
      .eq("id", personId)
      .eq("tree_id", treeId)
      .maybeSingle();

    if (!recheckErr && survivor) {
      // Genuinely still in the tree: the delete really did do nothing,
      // and the snapshot outlived the delete it was taken for. Left in
      // place it would be a trash entry offering to restore a person who
      // never left — and now one carrying a medical snapshot too.
      await rollbackAudit();
      if (!error || error.code === "42501") {
        // No error and no row deleted, yet the person is readable: RLS
        // filtered the DELETE while the SELECT policy still shows them
        // — a member who may read this tree but not write it.
        return {
          ok: false,
          error: "forbidden",
          message: "You don't have permission to delete from this tree.",
        };
      }
      return { ok: false, error: "unknown", message: error.message };
    }

    if (recheckErr) {
      // We don't know. Keep the snapshot and say so: a trash entry
      // nobody needed can be purged in one click, a snapshot nobody kept
      // cannot be rebuilt at all.
      logger.error(
        { err: recheckErr, treeId, personId, auditId },
        "deletePerson could not confirm whether the person survived the delete — keeping the trash entry"
      );
      return {
        ok: false,
        error: "unknown",
        message:
          "Could not confirm the delete. Refresh the tree — the person may already be in the trash.",
      };
    }

    // The person is gone. Either our own delete landed and only its
    // acknowledgement was lost, or somebody else deleted them first. The
    // snapshot stays either way, with one exception: if the other
    // deleter already wrote a trash entry, ours duplicates a snapshot
    // that is already safe. Matched on the person, excluding our own row
    // by id — the same person can have older entries from an earlier
    // delete-and-restore cycle, and those are legitimate history.
    const { data: otherEntry } = await db
      .from("deletion_audit")
      .select("id")
      .eq("tree_id", treeId)
      .eq("original_person_id", personId)
      .is("restored_at", null)
      .neq("id", auditId)
      .limit(1)
      .maybeSingle();
    if (otherEntry) {
      await rollbackAudit();
      return {
        ok: false,
        error: "not_found",
        message: "Person no longer exists (or you can't see it).",
      };
    }
    logger.warn(
      { err: error, treeId, personId, auditId },
      "deletePerson could not confirm its own delete, but the person is gone — keeping the trash entry"
    );
  }

  revalidateTag(`trash:${treeId}`);
  revalidateTag(`dashboard:${treeId}`);
  return { ok: true, ...(explainedDelete?.discussionId ? {discussionId:explainedDelete.discussionId}: {}) };
}

// Restore a previously-deleted person from the deletion_audit table.
// Re-creates the person with the same UUID so any bookmarks / URLs that
// referenced them continue to work. Re-inserts every relation whose
// OTHER endpoint still exists; skipped edges are reported so the user
// can rewire them manually.

// Of the place ids in a snapshot, which no longer exist? Returns an empty
// set when there is nothing to check or the check itself fails — a
// restore should not be blocked by our inability to verify.
async function unresolvablePlaceIds(
  db: SupabaseClient,
  treeId: string,
  candidates: unknown[]
): Promise<Set<string>> {
  const ids = Array.from(
    new Set(candidates.filter((v): v is string => typeof v === "string" && v.length > 0))
  );
  if (ids.length === 0) return new Set();

  const { data, error } = await db
    .from("places")
    .select("id")
    .eq("tree_id", treeId)
    .in("id", ids);
  if (error) return new Set();

  const found = new Set((data ?? []).map((r) => (r as { id: string }).id));
  return new Set(ids.filter((id) => !found.has(id)));
}

export type RestorePersonResult =
  | { ok: true; personId: string; skippedRelations: number }
  | {
      ok: false;
      error: "not_found" | "already_restored" | "conflict" | "forbidden" | "unknown";
      message: string;
    };

export async function restorePerson(
  treeId: string,
  auditId: string
): Promise<RestorePersonResult> {
  const db = await createSupabaseServerClient();

  const { data: audit, error: readErr } = await db
    .from("deletion_audit")
    .select("*")
    .eq("id", auditId)
    .eq("tree_id", treeId)
    .maybeSingle();
  if (readErr) return { ok: false, error: "unknown", message: readErr.message };
  if (!audit) {
    return {
      ok: false,
      error: "not_found",
      message: "That deletion record is gone.",
    };
  }
  if (audit.restored_at) {
    return {
      ok: false,
      error: "already_restored",
      message: "This person has already been restored.",
    };
  }

  // 1) Insert the person back with the same UUID. The persons PK is the
  //    UUID; if somebody else already recreated a row with that id, we
  //    get a conflict.
  const snap = { ...(audit.person_snapshot as Record<string, unknown>) };
  // A snapshot is a whole row, so it carries place uuids with no foreign
  // key behind them. If one of those places is gone the insert fails with
  // 23503 and the person can never leave the trash — the snapshot is the
  // only copy, so that is a permanent loss of a human being's record over
  // a missing link to a town. Drop the reference instead and let the rest
  // of the person come back.
  const missingPlaces = await unresolvablePlaceIds(db, treeId, [
    snap.birth_place_id,
    snap.death_place_id,
  ]);
  if (missingPlaces.size > 0) {
    for (const col of ["birth_place_id", "death_place_id"] as const) {
      if (typeof snap[col] === "string" && missingPlaces.has(snap[col] as string)) {
        snap[col] = null;
      }
    }
    logger.warn(
      { treeId, auditId, missing: Array.from(missingPlaces) },
      "restorePerson dropped a place reference that no longer exists"
    );
  }
  // `updated_at` will be touched by the set_updated_at trigger; that's
  // fine. We keep everything else exactly as snapshotted.
  const { error: insErr } = await db.from("persons").insert(snap);
  if (insErr) {
    if (insErr.code === "23505") {
      // The person is already back. Either somebody else restored them —
      // in which case the audit row would be stamped and we'd have
      // returned at the gate above — or an earlier attempt of THIS
      // restore got the person in and then failed further down, on their
      // relations. That entry is left open on purpose so it can be
      // retried, and refusing here is what made the retry impossible:
      // every later attempt died on this same insert and never reached
      // the relations again. Everything after this point is an idempotent
      // upsert, so carry on and finish the job.
      const { data: alreadyThere } = await db
        .from("persons")
        .select("id")
        .eq("tree_id", treeId)
        .eq("id", audit.original_person_id as string)
        .maybeSingle();
      if (!alreadyThere) {
        return {
          ok: false,
          error: "conflict",
          message: "A person with that id already exists. It may have been restored elsewhere.",
        };
      }
      logger.warn(
        { treeId, auditId, personId: audit.original_person_id },
        "restorePerson resuming an earlier attempt that left the person in place"
      );
    } else if (insErr.code === "42501") {
      return {
        ok: false,
        error: "forbidden",
        message: "You don't have permission to restore in this tree.",
      };
    } else {
      return { ok: false, error: "unknown", message: insErr.message };
    }
  }

  // 1b) Put the gallery back. The storage objects were never removed, so
  //     re-inserting the rows against their original paths restores the
  //     photos intact. ignoreDuplicates keeps a double restore idempotent
  //     rather than failing on the storage_path unique index.
  //
  //     Best-effort on purpose: a person restored without their photos is
  //     recoverable (the objects are still there and the audit row keeps
  //     the snapshot until it's purged), whereas aborting here would
  //     leave the person half-restored with no edges.
  const photoSnap =
    (audit.photos_snapshot as Array<Record<string, unknown>> | null) ?? [];
  if (photoSnap.length > 0) {
    const { error: photoErr } = await db
      .from("person_photos")
      .upsert(photoSnap, { onConflict: "id", ignoreDuplicates: true });
    if (photoErr) {
      logger.error(
        { err: photoErr, treeId, auditId },
        "restorePerson could not restore the photo gallery"
      );
    }
  }

  // 1c) Put the medical record back. Conditions first, then documents —
  //      the composite FK means a document cannot exist without its
  //      condition. The encrypted objects were never removed by the soft
  //      delete, so re-inserting the rows against their original paths
  //      makes the attachments openable again.
  //
  //      Service role for the same reason deletePerson uses it: an editor
  //      may restore a person without being allowed to read their medical
  //      data. Best-effort and logged, like the gallery — aborting here
  //      would leave the person half-restored with no edges.
  {
    const { serviceSupabase } = await import("@/lib/supabase/service");
    const svc = serviceSupabase();
    const { data: side, error: sideErr } = await svc
      .from("deletion_audit_medical")
      .select("conditions_snapshot, documents_snapshot")
      .eq("audit_id", auditId)
      .maybeSingle();
    if (sideErr) {
      logger.error(
        { err: sideErr, treeId, auditId },
        "restorePerson could not read the medical snapshot"
      );
    } else if (side) {
      const conditionSnap =
        (side.conditions_snapshot as Array<Record<string, unknown>> | null) ?? [];
      const documentSnap =
        (side.documents_snapshot as Array<Record<string, unknown>> | null) ?? [];
      let conditionsBack = true;
      if (conditionSnap.length > 0) {
        const { error: condErr } = await svc
          .from("medical_conditions")
          .upsert(conditionSnap, { onConflict: "id", ignoreDuplicates: true });
        if (condErr) {
          conditionsBack = false;
          logger.error(
            { err: condErr, treeId, auditId },
            "restorePerson could not restore medical conditions"
          );
        }
      }
      // Skipped rather than attempted-and-failed when the conditions
      // didn't come back: the composite FK guarantees the documents
      // cannot land, and a second log line about a foreign-key violation
      // buries the one that says what actually went wrong. The side row
      // is left in place either way, so the record survives for a retry.
      if (documentSnap.length > 0 && conditionsBack) {
        const { error: docErr } = await svc
          .from("medical_documents")
          .upsert(documentSnap, { onConflict: "id", ignoreDuplicates: true });
        if (docErr) {
          logger.error(
            { err: docErr, treeId, auditId },
            "restorePerson could not restore medical documents"
          );
        }
      }
    }
  }

  // 2) Re-insert relations. Skip any whose other endpoint no longer
  //    exists. Do one round-trip to check existence of all referenced
  //    persons, then bulk insert the survivable ones.
  const rels = ((audit.relations_snapshot as Array<Record<string, unknown>>) ?? []).map((r) => ({
    ...r,
  }));
  // Same as the person's own places: a relation snapshot carries place
  // uuids with no FK behind them, and one that has since gone would fail
  // the whole upsert and cost the family every edge this person had.
  {
    const missing = await unresolvablePlaceIds(
      db,
      treeId,
      rels.flatMap((r) => [r.marriage_place_id, r.end_place_id])
    );
    if (missing.size > 0) {
      for (const r of rels) {
        for (const col of ["marriage_place_id", "end_place_id"] as const) {
          if (typeof r[col] === "string" && missing.has(r[col] as string)) r[col] = null;
        }
      }
      logger.warn(
        { treeId, auditId, missing: Array.from(missing) },
        "restorePerson dropped relation place references that no longer exist"
      );
    }
  }
  const otherIds = new Set<string>();
  for (const r of rels) {
    const p1 = r.person1_id as string;
    const p2 = r.person2_id as string;
    if (p1 !== audit.original_person_id) otherIds.add(p1);
    if (p2 !== audit.original_person_id) otherIds.add(p2);
  }
  let existingOthers = new Set<string>();
  if (otherIds.size > 0) {
    const { data: others } = await db
      .from("persons")
      .select("id")
      .eq("tree_id", treeId)
      .in("id", Array.from(otherIds));
    existingOthers = new Set((others ?? []).map((x) => x.id as string));
  }
  const survivable = rels.filter((r) => {
    const p1 = r.person1_id as string;
    const p2 = r.person2_id as string;
    const otherA = p1 === audit.original_person_id ? p2 : p1;
    return existingOthers.has(otherA);
  });
  const skippedRelations = rels.length - survivable.length;

  if (survivable.length > 0) {
    // Dedupe against the relations_tree_unique_edge index — another
    // edge with the same (p1, p2, kind) could have been recreated
    // manually while this person was in the trash.
    const { error: relErr } = await db
      .from("relations")
      .upsert(survivable, {
        onConflict: "tree_id,person1_id,person2_id,kind",
        ignoreDuplicates: true,
      });
    if (relErr) {
      // The person is back but their edges are not. Deliberately do NOT
      // mark the audit row restored: the entry gate refuses an already
      // restored row, so doing that here would turn a retryable partial
      // restore into the permanent loss of every parent, partner and
      // child this person had. Leaving the row open means the family can
      // press Restore again once whatever caused this is fixed.
      logger.error(
        { err: relErr, treeId, auditId, edges: survivable.length },
        "restorePerson could not restore relations"
      );
      revalidateTag(`trash:${treeId}`);
      revalidateTag(`dashboard:${treeId}`);
      return {
        ok: true,
        personId: audit.original_person_id as string,
        skippedRelations: rels.length,
      };
    }
  }

  await markAuditRestored(treeId, auditId);

  revalidateTag(`trash:${treeId}`);
  revalidateTag(`dashboard:${treeId}`);
  return {
    ok: true,
    personId: audit.original_person_id as string,
    skippedRelations,
  };
}

/**
 * Stamp restored_at on a trash entry whose person is now back in the tree.
 *
 * Service role, and checked. This used to be a fire-and-forget UPDATE
 * through the caller's client, which is a worse idea than it looks:
 * deletion_audit_update (0029:80-91) is memberships-only, and a row left
 * with restored_at NULL describes a person who is demonstrably alive.
 * emptyTrash then treats that row as doomed and — since this change set
 * gave it the power to remove objects — deletes the photos and encrypted
 * documents of a person whose rows are still live. The restore itself was
 * already authorized under the caller's own RLS; this is bookkeeping
 * about it, and it has to land.
 */
async function markAuditRestored(treeId: string, auditId: string): Promise<void> {
  const { serviceSupabase } = await import("@/lib/supabase/service");
  const { error, count } = await serviceSupabase()
    .from("deletion_audit")
    .update({ restored_at: new Date().toISOString() }, { count: "exact" })
    .eq("id", auditId);
  if (error || (count ?? 0) === 0) {
    logger.error(
      { err: error, treeId, auditId },
      "restorePerson could not stamp restored_at — the trash entry still reads as unrestored"
    );
  }
}

// Forget a single trash entry forever. The person row was already removed
// by the original soft-delete, so all that's left in trash is the audit
// row + its snapshot — dropping it makes the deletion truly irreversible.

export type DeleteAuditResult =
  | { ok: true }
  | {
      ok: false;
      error: "not_found" | "forbidden" | "mfa_verify" | "unknown";
      message: string;
      /** Only on "mfa_verify": where to go to satisfy the gate. */
      redirectTo?: string;
    };

export async function deleteAuditPermanently(
  treeId: string,
  auditId: string
): Promise<DeleteAuditResult> {
  const db = await createSupabaseServerClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) {
    return {
      ok: false,
      error: "forbidden",
      message: "You must be signed in.",
    };
  }

  // Irreversible: demand a fresh second-factor verification. Reported as
  // "mfa_verify" rather than "forbidden" so the trash UI can tell "you
  // need to re-verify" apart from "you're not allowed" and show the link.
  {
    const { requireMfaStepUp } = await import("@/lib/auth/mfa-stepup");
    const mfa = await requireMfaStepUp(db as unknown as SupabaseClient, {
      fresh: true,
      next: `/t/${treeId}/trash`,
    });
    if (!mfa.ok) {
      return {
        ok: false,
        error: "mfa_verify",
        message: mfa.message,
        redirectTo: mfa.redirectTo,
      };
    }
  }

  const { data: membership } = await db
    .from("memberships")
    .select("role")
    .eq("tree_id", treeId)
    .eq("user_id", user.id)
    .maybeSingle();
  const { data: tree } = await db
    .from("trees")
    .select("owner_id")
    .eq("id", treeId)
    .maybeSingle();
  const isOwner =
    membership?.role === "owner" || tree?.owner_id === user.id;
  if (!isOwner) {
    return {
      ok: false,
      error: "forbidden",
      message: "Only the tree owner can permanently delete trash entries.",
    };
  }

  // Read the photo paths before the snapshot goes. This is the one place
  // that may destroy them: the entry is unrestored (the filter below
  // enforces it), so nothing references these objects and nothing ever
  // will again. Leaving them would mean every permanently-forgotten
  // person keeps billing for photos no one can reach.
  const { data: auditRow } = await db
    .from("deletion_audit")
    .select("photos_snapshot, models_snapshot")
    .eq("id", auditId)
    .eq("tree_id", treeId)
    .is("restored_at", null)
    .maybeSingle();
  let photoPaths = collectStoragePaths(auditRow?.photos_snapshot);
  let modelPaths = collectStoragePaths(auditRow?.models_snapshot);

  // Same read, one table over: the medical side row cascades away with
  // the audit row, so this is the last moment anything knows which
  // encrypted blobs belonged to this person. 0049's retention purge
  // deliberately refuses to touch these rows precisely so that this
  // owner-only, fresh-2FA path is the only thing that can release them.
  let docPaths: string[] = [];
  if (auditRow) {
    const { serviceSupabase } = await import("@/lib/supabase/service");
    const { data: side } = await serviceSupabase()
      .from("deletion_audit_medical")
      .select("documents_snapshot")
      .eq("audit_id", auditId)
      .maybeSingle();
    docPaths = collectStoragePaths(side?.documents_snapshot);
  }

  const {
    data: purgedRows,
    error,
    count,
  } = await db
    .from("deletion_audit")
    .delete({ count: "exact" })
    .eq("id", auditId)
    .eq("tree_id", treeId)
    .is("restored_at", null)
    .select("id");

  if (error) {
    if (error.code === "42501") {
      return {
        ok: false,
        error: "forbidden",
        message: "You don't have permission to purge this trash entry.",
      };
    }
    return { ok: false, error: "unknown", message: error.message };
  }
  if ((purgedRows?.length ?? 0) === 0 && (count ?? 0) === 0) {
    // A row back or a non-zero count is proof; the absence of both is
    // not. `count` arrives as null whenever the Content-Range header
    // does not survive the trip, and reporting "that entry no longer
    // exists" for a row that has in fact just been deleted shows the
    // user a failed purge on an entry that is gone — and skips the
    // storage cleanup below, stranding those bytes with no row left
    // naming them. So look before saying no.
    const { data: stillThere, error: recheckErr } = await db
      .from("deletion_audit")
      .select("id")
      .eq("id", auditId)
      .eq("tree_id", treeId)
      .maybeSingle();
    if (recheckErr || stillThere) {
      return {
        ok: false,
        error: "not_found",
        message: "That trash entry no longer exists.",
      };
    }
  }

  // Snapshot first, bytes second — the same order deletePersonPhoto uses.
  // A failed remove leaves an unreferenced object; the reverse would
  // leave a restorable-looking entry pointing at files that are gone.
  //
  // Service role, and only here. The storage delete policy is gated on
  // medical_person_visible(), which fails closed for a person who no
  // longer exists — so the owner's own client cannot reach the objects
  // of the person they just purged. Ownership and a fresh TOTP were both
  // verified above, so this is authorization the app has already done,
  // not authorization it is skipping.
  if (photoPaths.length > 0 || docPaths.length > 0 || modelPaths.length > 0) {
    const { serviceSupabase } = await import("@/lib/supabase/service");
    const svc = serviceSupabase();
    // "Unrestored" is no longer proof that nothing points at these
    // objects. A restore that brought the person back but failed on their
    // relations deliberately leaves the entry open so it can be retried —
    // which means a live person's photos and encrypted documents can be
    // sitting on exactly these paths. Ask, the way emptyTrash does,
    // instead of trusting the flag.
    photoPaths = await dropLivePaths(svc, "person_photos", treeId, photoPaths);
    docPaths = await dropLivePaths(svc, "medical_documents", treeId, docPaths);
    modelPaths = await dropLivePaths(svc, "person_models", treeId, modelPaths);
    if (photoPaths.length > 0) {
      const { error: removeErr } = await svc.storage
        .from(PHOTO_BUCKET)
        .remove(photoPaths);
      if (removeErr) {
        logger.error(
          { err: removeErr, treeId, auditId },
          "deleteAuditPermanently left orphaned photo objects"
        );
      }
    }
    if (modelPaths.length > 0) {
      const { error: removeErr } = await svc.storage
        .from(MODEL_BUCKET)
        .remove(modelPaths);
      if (removeErr) {
        logger.error(
          { err: removeErr, treeId, auditId },
          "deleteAuditPermanently left orphaned model objects"
        );
      }
    }
    if (docPaths.length > 0) {
      const { error: removeErr } = await svc.storage
        .from(MEDICAL_DOC_BUCKET)
        .remove(docPaths);
      if (removeErr) {
        logger.error(
          { err: removeErr, treeId, auditId },
          "deleteAuditPermanently left orphaned medical document objects"
        );
      }
    }
  }

  revalidateTag(`trash:${treeId}`);
  return { ok: true };
}

/**
 * Pull storage_path values out of a snapshot column.
 *
 * The snapshots are jsonb written from whole table rows, so a bad or
 * hand-edited entry can be anything at all; anything that isn't a
 * non-empty string is dropped rather than handed to storage.remove().
 */
/**
 * Read every row of a query, a page at a time.
 *
 * PostgREST truncates any response at `max_rows` (1000, set in
 * supabase/config.toml) and says nothing about it. That is fine for a
 * list the user is scrolling and dangerous for a list that decides which
 * files to delete.
 */
async function readAllPages<T>(
  page: (from: number, to: number) => Promise<T[]>
): Promise<T[]> {
  const SIZE = 1000;
  const out: T[] = [];
  for (let from = 0; ; from += SIZE) {
    const rows = await page(from, from + SIZE - 1);
    out.push(...rows);
    if (rows.length < SIZE) return out;
    // Runaway guard: 100k paths is far past anything real, and an
    // endless loop here would hold a serverless function open.
    if (out.length >= 100_000) return out;
  }
}

/**
 * Remove from `paths` any object a live row in `table` still references.
 * Queried in chunks so the `in(...)` filter can't blow the URL length.
 */
async function dropLivePaths(
  svc: SupabaseClient,
  table: "person_photos" | "medical_documents" | "person_models",
  treeId: string,
  paths: string[]
): Promise<string[]> {
  if (paths.length === 0) return paths;
  const live = new Set<string>();
  // person_photos gained a second path column in 0068. A colourised
  // derivative is referenced by color_path and never by storage_path, so
  // checking one column would let a purge delete an object a restored
  // person is still using.
  //
  // One query per column rather than an `.or()` filter string: these
  // values are bucket paths full of slashes and dots, and hand-building
  // PostgREST filter syntax around user-influenced strings is how an
  // escaping bug becomes a data-loss bug. `.in()` does its own quoting.
  const pathColumns: Array<"storage_path" | "color_path" | "preview_path"> =
    table === "person_photos"
      ? ["storage_path", "color_path"]
      : table === "person_models"
      ? ["storage_path", "preview_path"]
      : ["storage_path"];
  for (let i = 0; i < paths.length; i += 100) {
    const chunk = paths.slice(i, i + 100);
    for (const column of pathColumns) {
      const { data, error } = await svc
        .from(table)
        .select(column)
        .eq("tree_id", treeId)
        .in(column, chunk);
      if (error) {
        // Fail safe, not open: if we can't prove a path is dead, don't
        // delete it. An orphaned object costs pennies; a deleted live one
        // is gone.
        logger.error(
          { err: error, treeId, table, column },
          "emptyTrash could not verify which objects are still referenced"
        );
        return [];
      }
      for (const row of data ?? []) {
        const p = (row as Record<string, unknown>)[column];
        if (typeof p === "string") live.add(p);
      }
    }
  }
  return paths.filter((p) => !live.has(p));
}

/**
 * Every object one snapshot's rows own — the originals AND their
 * colourised derivatives (0068).
 *
 * The snapshot is written with `select("*")`, so `color_path` rides along
 * for free; reading it here is what stops a permanently-forgotten person
 * from leaving a colourised copy of their face in the bucket, billable
 * and unreachable, after the original has gone.
 *
 * Rows snapshotted before 0068 simply have no such key, which is correct
 * rather than lucky: the column did not exist, so no derivative did
 * either.
 */
function collectStoragePaths(snapshot: unknown): string[] {
  if (!Array.isArray(snapshot)) return [];
  const out: string[] = [];
  for (const row of snapshot) {
    if (!row || typeof row !== "object") continue;
    const r = row as {
      storage_path?: unknown;
      color_path?: unknown;
      preview_path?: unknown;
    };
    if (typeof r.storage_path === "string" && r.storage_path.length > 0) {
      out.push(r.storage_path);
    }
    if (typeof r.color_path === "string" && r.color_path.length > 0) {
      out.push(r.color_path);
    }
    if (typeof r.preview_path === "string" && r.preview_path.length > 0) {
      out.push(r.preview_path);
    }
  }
  return out;
}

// Wipe every unrestored trash entry for a tree in a single round-trip.
// Restored entries (already pulled back into the live tree) are left
// alone — the 90-day audit-retention cron handles those.

export type EmptyTrashResult =
  | { ok: true; purged: number }
  | {
      ok: false;
      error: "forbidden" | "mfa_verify" | "unknown";
      message: string;
      redirectTo?: string;
    };

export async function emptyTrash(treeId: string): Promise<EmptyTrashResult> {
  const db = await createSupabaseServerClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) {
    return {
      ok: false,
      error: "forbidden",
      message: "You must be signed in.",
    };
  }

  // Irreversible bulk purge: demand a fresh second-factor verification.
  {
    const { requireMfaStepUp } = await import("@/lib/auth/mfa-stepup");
    const mfa = await requireMfaStepUp(db as unknown as SupabaseClient, {
      fresh: true,
      next: `/t/${treeId}/trash`,
    });
    if (!mfa.ok) {
      return {
        ok: false,
        error: "mfa_verify",
        message: mfa.message,
        redirectTo: mfa.redirectTo,
      };
    }
  }

  const { data: membership } = await db
    .from("memberships")
    .select("role")
    .eq("tree_id", treeId)
    .eq("user_id", user.id)
    .maybeSingle();
  const { data: tree } = await db
    .from("trees")
    .select("owner_id")
    .eq("id", treeId)
    .maybeSingle();
  const isOwner =
    membership?.role === "owner" || tree?.owner_id === user.id;
  if (!isOwner) {
    return {
      ok: false,
      error: "forbidden",
      message: "Only the tree owner can empty the trash.",
    };
  }

  // Collect the objects this purge is about to make unreachable, before
  // the rows carrying their paths go. The `restored_at is null` filter
  // matches the DELETE below exactly, and matching it is the whole point:
  // a restored entry's photos and documents are referenced by live rows
  // again, so reading those snapshots too would delete files that are
  // still in use.
  //
  // Read in pages, not in one shot: PostgREST caps a response at
  // `max_rows = 1000` (supabase/config.toml), while the DELETE below is
  // uncapped. A single select would collect paths for the first thousand
  // entries, delete all of them, and strand the rest of the bytes with no
  // row left naming them.
  let doomedRows: Array<{
    id: string;
    photos_snapshot: unknown;
    models_snapshot: unknown;
  }>;
  try {
    doomedRows = await readAllPages(async (from, to) => {
      const { data, error } = await db
        .from("deletion_audit")
        .select("id, photos_snapshot, models_snapshot")
        .eq("tree_id", treeId)
        .is("restored_at", null)
        .order("id", { ascending: true })
        .range(from, to);
      if (error) throw new Error(error.message);
      return (data ?? []) as Array<{
        id: string;
        photos_snapshot: unknown;
        models_snapshot: unknown;
      }>;
    });
  } catch (err) {
    return {
      ok: false,
      error: "unknown",
      message: err instanceof Error ? err.message : String(err),
    };
  }

  let photoPaths = doomedRows.flatMap((r) => collectStoragePaths(r.photos_snapshot));
  let modelPaths = doomedRows.flatMap((r) =>
    collectStoragePaths(r.models_snapshot)
  );
  let docPaths: string[] = [];
  if (doomedRows.length > 0) {
    const { serviceSupabase } = await import("@/lib/supabase/service");
    const svc = serviceSupabase();
    // Fetched by tree and filtered here rather than with `.in(ids)`: a
    // thousand uuids in a PostgREST query string is a 36 KB URL.
    const doomedIds = new Set(doomedRows.map((r) => r.id));
    const sideRows = await readAllPages(async (from, to) => {
      const { data } = await svc
        .from("deletion_audit_medical")
        .select("audit_id, documents_snapshot")
        .eq("tree_id", treeId)
        .order("audit_id", { ascending: true })
        .range(from, to);
      return (data ?? []) as Array<{ audit_id: string; documents_snapshot: unknown }>;
    });
    docPaths = sideRows
      .filter((r) => doomedIds.has(r.audit_id))
      .flatMap((r) => collectStoragePaths(r.documents_snapshot));

    // Last line of defence before anything irreversible: drop any path a
    // LIVE row still points at. Reaching this state needs a trash entry
    // that says "not restored" about a person who is — which
    // markAuditRestored() now works hard to prevent — but the cost of
    // being wrong here is a permanently unopenable medical document, so
    // the cheap check earns its place.
    photoPaths = await dropLivePaths(svc, "person_photos", treeId, photoPaths);
    docPaths = await dropLivePaths(svc, "medical_documents", treeId, docPaths);
    modelPaths = await dropLivePaths(svc, "person_models", treeId, modelPaths);
  }

  const { error, count } = await db
    .from("deletion_audit")
    .delete({ count: "exact" })
    .eq("tree_id", treeId)
    .is("restored_at", null);

  if (error) {
    if (error.code === "42501") {
      return {
        ok: false,
        error: "forbidden",
        message: "You don't have permission to empty the trash on this tree.",
      };
    }
    return { ok: false, error: "unknown", message: error.message };
  }

  // Rows first, bytes second — the order deleteAuditPermanently uses, for
  // the same reason. Until 0049 this function removed no objects at all,
  // so emptying the trash left every purged person's photos billing
  // forever; that is fixed here alongside the documents.
  if (photoPaths.length > 0 || docPaths.length > 0 || modelPaths.length > 0) {
    const { serviceSupabase } = await import("@/lib/supabase/service");
    const svc = serviceSupabase();
    if (photoPaths.length > 0) {
      const { error: removeErr } = await svc.storage
        .from(PHOTO_BUCKET)
        .remove(photoPaths);
      if (removeErr) {
        logger.error(
          { err: removeErr, treeId },
          "emptyTrash left orphaned photo objects"
        );
      }
    }
    if (modelPaths.length > 0) {
      const { error: removeErr } = await svc.storage
        .from(MODEL_BUCKET)
        .remove(modelPaths);
      if (removeErr) {
        logger.error(
          { err: removeErr, treeId },
          "emptyTrash left orphaned model objects"
        );
      }
    }
    if (docPaths.length > 0) {
      const { error: removeErr } = await svc.storage
        .from(MEDICAL_DOC_BUCKET)
        .remove(docPaths);
      if (removeErr) {
        logger.error(
          { err: removeErr, treeId },
          "emptyTrash left orphaned medical document objects"
        );
      }
    }
  }

  revalidateTag(`trash:${treeId}`);
  return { ok: true, purged: count ?? 0 };
}

// ─── Relation editing ──────────────────────────────────────────────────
//
// Adding / removing parent, partner, child edges. The rules from M2's
// schema are enforced server-side before we hit the DB so we can return
// friendly errors instead of opaque constraint violations:
//
//  1. No self-loops (person1 !== person2).
//  2. For symmetric kinds (partner, lives_with), canonicalize so
//     person1_id < person2_id — matches the table CHECK.
//  3. No parent_child cycles: reject if `parent` is already a descendant
//     of `child` (directly or transitively).
//  4. The UNIQUE index on (tree_id, person1_id, person2_id, kind)
//     handles duplicates — we surface that as a friendly message.
//
// We deliberately DO NOT block a 3rd parent on a child at the DB/API
// level. The source data has real cases (unmerged duplicates) and the
// renderer caps at 2 for layout; blocking edits would be wrong.

export type RelationKind = "partner" | "parent_child" | "lives_with";

export type RelationMutationResult =
  | { ok: true; discussionId?: string }
  | {
      ok: false;
      error: "self_loop" | "duplicate" | "cycle" | "forbidden" | "validation" | "unknown";
      message: string;
    };

export async function addRelation(
  treeId: string,
  person1Id: string,
  person2Id: string,
  kind: RelationKind,
  explanation?: Explanation
): Promise<RelationMutationResult> {
  if (person1Id === person2Id) {
    return { ok: false, error: "self_loop", message: "A person can't relate to themselves." };
  }

  const db = await createSupabaseServerClient();

  // Canonicalize symmetric pairs so person1_id < person2_id. That
  // matches the table CHECK from the 0001 migration; violating it
  // would return a cryptic 23514.
  let p1 = person1Id;
  let p2 = person2Id;
  if (kind === "partner" || kind === "lives_with") {
    if (p1 > p2) [p1, p2] = [p2, p1];
  }

  if (kind === "parent_child") {
    // Parent-child cycle check via a recursive CTE on the DB (see
    // migration 0014). Replaces a paginated client-side BFS that was
    // making ~22 sequential round-trips on a 13k-person tree.
    const { data: cycle, error: cycleErr } = await (db as unknown as {
      rpc: (
        fn: string,
        args: Record<string, unknown>
      ) => Promise<{ data: boolean | null; error: { message: string } | null }>;
    }).rpc("would_create_parent_child_cycle", {
      p_tree_id: treeId,
      p_child_id: p1,
      p_parent_id: p2,
    });
    if (cycleErr) {
      logger.error({ err: cycleErr, treeId, p1, p2 }, "cycle check failed");
      return { ok: false, error: "unknown", message: cycleErr.message };
    }
    if (cycle === true) {
      return {
        ok: false,
        error: "cycle",
        message: "That edge would create a parent-child cycle.",
      };
    }
  }

  const explained = explanation ? await explainedMutation(db,treeId,"relation.insert",{person1_id:p1,person2_id:p2,kind},explanation) : null;
  const { error } = explained ?? await db.from("relations").insert({
    tree_id: treeId,
    person1_id: p1,
    person2_id: p2,
    kind,
    marriage_flag: false,
  });

  if (error) {
    if (error.code === "23505") {
      return {
        ok: false,
        error: "duplicate",
        message: "That relation already exists.",
      };
    }
    if (error.code === "42501") {
      return {
        ok: false,
        error: "forbidden",
        message: "You don't have permission to edit this tree.",
      };
    }
    return { ok: false, error: "unknown", message: error.message };
  }

  revalidateTag(`dashboard:${treeId}`);
  return { ok: true, ...(explained?.discussionId ? {discussionId:explained.discussionId}: {}) };
}

export async function removeRelation(
  treeId: string,
  person1Id: string,
  person2Id: string,
  kind: RelationKind,
  explanation?: Explanation
): Promise<RelationMutationResult> {
  const db = await createSupabaseServerClient();

  // We don't know the exact stored direction for symmetric kinds, so
  // canonicalize the same way we insert.
  let p1 = person1Id;
  let p2 = person2Id;
  if (kind === "partner" || kind === "lives_with") {
    if (p1 > p2) [p1, p2] = [p2, p1];
  }

  const explained = explanation ? await explainedMutation(db,treeId,"relation.delete",{person1_id:p1,person2_id:p2,kind},explanation) : null;
  const { error, count } = explained ?? await db
    .from("relations")
    .delete({ count: "exact" })
    .eq("tree_id", treeId)
    .eq("person1_id", p1)
    .eq("person2_id", p2)
    .eq("kind", kind);

  if (error) {
    if (error.code === "42501") {
      return {
        ok: false,
        error: "forbidden",
        message: "You don't have permission to edit this tree.",
      };
    }
    return { ok: false, error: "unknown", message: error.message };
  }
  if ((count ?? 0) === 0) {
    return {
      ok: false,
      error: "validation",
      message: "That relation no longer exists. Reload to see the latest.",
    };
  }

  revalidateTag(`dashboard:${treeId}`);
  return { ok: true, ...(explained?.discussionId ? {discussionId:explained.discussionId}: {}) };
}

// Mark (or unmark) a partner relation as ended — divorce/separation.
// Never deletes the relation row; only flips is_ended (+ optional
// end_date_raw, decoded server-side by the 0037 trigger, + optional
// end place from 0044). Unmarking clears the date and place so a
// re-mark starts from "unknown" again.

export async function setRelationEnded(
  treeId: string,
  person1Id: string,
  person2Id: string,
  ended: boolean,
  endDateRaw?: string,
  endPlace?: string,
  explanation?: Explanation
): Promise<RelationMutationResult> {
  const parsed = RelationEndedSchema.safeParse({ ended, endDateRaw, endPlace });
  if (!parsed.success) {
    return { ok: false, error: "validation", message: "Invalid divorce date." };
  }

  const db = (await createSupabaseServerClient()) as unknown as SupabaseClient;

  // Canonicalize the same way addRelation/removeRelation do — partner
  // rows are stored with person1_id < person2_id.
  let p1 = person1Id;
  let p2 = person2Id;
  if (p1 > p2) [p1, p2] = [p2, p1];

  const resolvedEndPlace =
    parsed.data.ended && parsed.data.endPlace?.trim()
      ? await resolveOrCreatePlace(db, treeId, parsed.data.endPlace)
      : ({ ok: true, placeId: null } as PlaceResolution);
  const placeId = resolvedEndPlace.ok ? resolvedEndPlace.placeId : null;

  const patch = {
      is_ended: parsed.data.ended,
      end_date_raw: parsed.data.ended ? parsed.data.endDateRaw || null : null,
      end_place_id: placeId,
      // Whenever we have no id — no match, or a lookup/insert that failed
      // — end_place_text keeps the typed name rather than dropping it on
      // the floor. That is why this path can carry on where updatePerson
      // has to refuse: nothing the user typed is lost either way.
      end_place_text:
        parsed.data.ended && !placeId ? parsed.data.endPlace?.trim() ?? "" : "",
    };
  const explained = explanation ? await explainedMutation(db,treeId,"relation.update",{person1_id:p1,person2_id:p2,kind:"partner",patch},explanation) : null;
  const { error, count } = explained ?? await db
    .from("relations")
    .update(patch, { count: "exact" })
    .eq("tree_id", treeId)
    .eq("person1_id", p1)
    .eq("person2_id", p2)
    .eq("kind", "partner");

  if (error) {
    if (error.code === "42501") {
      return {
        ok: false,
        error: "forbidden",
        message: "You don't have permission to edit this tree.",
      };
    }
    return { ok: false, error: "unknown", message: error.message };
  }
  if ((count ?? 0) === 0) {
    return {
      ok: false,
      error: "validation",
      message: "That relation no longer exists. Reload to see the latest.",
    };
  }

  revalidateTag(`dashboard:${treeId}`);
  return { ok: true, ...(explained?.discussionId ? {discussionId:explained.discussionId}: {}) };
}

// Full partner-relation editor: type, marriage date + place, and the
// ending. Distinct from setRelationEnded, which stays as the two-click
// "Markeer als gescheiden…" shortcut.
//
// `dirty` names the fields the form actually touched. Only those reach
// the UPDATE. That matters because the DB stores Haza-packed integers in
// marriage_date_raw for imported rows: writing back an untouched field
// would silently replace a lossless source encoding with the ISO string
// the form happens to display.

export type RelationDetailField =
  | "relationshipType"
  | "marriageDateRaw"
  | "marriagePlace"
  | "ended"
  | "endDateRaw"
  | "endPlace";

export async function updateRelationDetails(
  treeId: string,
  person1Id: string,
  person2Id: string,
  details: RelationDetails,
  dirty: RelationDetailField[],
  explanation?: Explanation
): Promise<RelationMutationResult> {
  const parsed = RelationDetailsSchema.safeParse(details);
  if (!parsed.success) {
    return {
      ok: false,
      error: "validation",
      message: parsed.error.issues[0].message,
    };
  }
  const touched = new Set(dirty);
  if (touched.size === 0) return { ok: true };

  const db = (await createSupabaseServerClient()) as unknown as SupabaseClient;

  let p1 = person1Id;
  let p2 = person2Id;
  if (p1 > p2) [p1, p2] = [p2, p1];

  const d = parsed.data;
  const patch: Record<string, unknown> = {};

  if (touched.has("relationshipType")) {
    patch.relationship_type = d.relationshipType;
    // marriage_flag predates the type column and still drives the
    // canvas "tr." label plus the dashboard counts — keep it in sync
    // rather than leaving two sources of truth.
    patch.marriage_flag = d.relationshipType === "married";
  }
  if (touched.has("marriageDateRaw")) {
    patch.marriage_date_raw = d.marriageDateRaw.trim() || null;
  }
  if (touched.has("marriagePlace")) {
    // No marriage_place_text column to fall back on, so a failed lookup
    // must stop the save rather than clear the recorded place.
    const marriagePlace = d.marriagePlace.trim()
      ? await resolveOrCreatePlace(db, treeId, d.marriagePlace)
      : ({ ok: true, placeId: null } as PlaceResolution);
    if (!marriagePlace.ok) {
      return placeSaveRefusal(marriagePlace, treeId);
    }
    patch.marriage_place_id = marriagePlace.placeId;
  }
  if (touched.has("ended")) {
    patch.is_ended = d.ended;
    if (!d.ended) {
      // Unmarking clears the ending's own fields, matching
      // setRelationEnded's undo. The relation row itself stays.
      patch.end_date_raw = null;
      patch.end_place_id = null;
      patch.end_place_text = "";
    }
  }
  if (d.ended && touched.has("endDateRaw")) {
    patch.end_date_raw = d.endDateRaw.trim() || null;
  }
  if (d.ended && touched.has("endPlace")) {
    // end_place_text holds whatever we could not link, so this one can
    // carry on regardless of how the resolution went.
    const endPlace = d.endPlace.trim()
      ? await resolveOrCreatePlace(db, treeId, d.endPlace)
      : ({ ok: true, placeId: null } as PlaceResolution);
    const placeId = endPlace.ok ? endPlace.placeId : null;
    patch.end_place_id = placeId;
    patch.end_place_text = placeId ? "" : d.endPlace.trim();
  }

  if (Object.keys(patch).length === 0) return { ok: true };

  const explained = explanation ? await explainedMutation(db,treeId,"relation.update",{person1_id:p1,person2_id:p2,kind:"partner",patch},explanation) : null;
  const { error, count } = explained ?? await db
    .from("relations")
    .update(patch, { count: "exact" })
    .eq("tree_id", treeId)
    .eq("person1_id", p1)
    .eq("person2_id", p2)
    .eq("kind", "partner");

  if (error) {
    if (error.code === "42501") {
      return {
        ok: false,
        error: "forbidden",
        message: "You don't have permission to edit this tree.",
      };
    }
    logger.error({ err: error, treeId, p1, p2 }, "updateRelationDetails failed");
    return { ok: false, error: "unknown", message: error.message };
  }
  if ((count ?? 0) === 0) {
    return {
      ok: false,
      error: "validation",
      message: "That relation no longer exists. Reload to see the latest.",
    };
  }

  revalidateTag(`dashboard:${treeId}`);
  return { ok: true, ...(explained?.discussionId ? {discussionId:explained.discussionId}: {}) };
}

// ─── Create + link a brand-new person ─────────────────────────────────
//
// Used when adding a parent / partner / child who isn't in the tree
// yet. Creates the person with the given name + gender (minimum
// viable — the user can edit full details afterwards) and immediately
// links them to `anchorPersonId` via the requested relation.
//
// The create and the link happen as two separate PostgREST calls, not
// a real DB transaction — Supabase's client doesn't expose multi-statement
// transactions. If the link step fails we best-effort delete the
// orphan person to keep the tree clean.

// What the caller needs to show the new person immediately, straight
// from the inserted row rather than re-derived on the client. The name
// split below is the server's business, and `updatedAt` is the
// optimistic-lock token the drawer's edit form will send back on the
// first save — a guessed value there costs a lost edit.
export type CreatedPerson = {
  id: string;
  name: string;
  firstName: string;
  surname: string;
  gender: "M" | "V" | "X";
  updatedAt: string;
};

export type CreateAndLinkResult =
  | { ok: true; newPersonId: string; person: CreatedPerson; discussionId?:string }
  | {
      ok: false;
      error:
        | "validation"
        | "cycle"
        | "duplicate"
        | "forbidden"
        | "unknown";
      message: string;
    };

export async function createPersonAndLink(
  treeId: string,
  anchorPersonId: string,
  role: "parent" | "partner" | "child",
  newPerson: {
    name: string;
    gender: "M" | "V" | "X";
  },
  explanation?: Explanation
): Promise<CreateAndLinkResult> {
  const parsedNew = CreatePersonSchema.safeParse(newPerson);
  if (!parsedNew.success) {
    return { ok: false, error: "validation", message: parsedNew.error.issues[0].message };
  }
  const name = newPerson.name.trim();
  if (!name) {
    return { ok: false, error: "validation", message: "Name is required." };
  }

  const db = await createSupabaseServerClient();

  // Split the name once, Dutch-aware (voornamen / tussenvoegsel /
  // achternaam), so the parts are right from the start and the editor
  // never needs the fix-it-up-by-hand ritual that used to lose
  // voornamen in the drawer.
  const { firstName, middleName, surname } = splitFullName(name);

  const explained = explanation ? await explainedMutation(db,treeId,"person.createLinked",{anchorId:anchorPersonId,role,person:{name,first_name:firstName,middle_name:middleName,surname,gender:newPerson.gender}},explanation) : null;
  // Create the person.
  const plainCreated = explained ? null : await db
    .from("persons")
    .insert({
      tree_id: treeId,
      name,
      first_name: firstName,
      middle_name: middleName,
      surname,
      gender: newPerson.gender,
      is_placeholder: false,
    })
    .select("id, name, first_name, surname, gender, updated_at")
    .single();
  const created = explained ? explained.data?.[0] : plainCreated?.data;
  const insertErr = explained ? explained.error : plainCreated?.error;

  if (insertErr) {
    if (insertErr.code === "42501") {
      return {
        ok: false,
        error: "forbidden",
        message: "You don't have permission to edit this tree.",
      };
    }
    return { ok: false, error: "unknown", message: insertErr.message };
  }
  const newPersonId = created!.id as string;

  // Link them. Direction of parent_child depends on the role:
  //  - "parent": newPerson is the parent of anchor   → (anchor, new)
  //  - "child":  newPerson is the child of anchor    → (new, anchor)
  //  - "partner": symmetric; addRelation canonicalizes.
  let linkResult: RelationMutationResult;
  if (explained) {
    linkResult = {ok:true};
  } else if (role === "parent") {
    linkResult = await addRelation(treeId, anchorPersonId, newPersonId, "parent_child");
  } else if (role === "child") {
    linkResult = await addRelation(treeId, newPersonId, anchorPersonId, "parent_child");
  } else {
    linkResult = await addRelation(treeId, anchorPersonId, newPersonId, "partner");
  }

  if (!linkResult.ok) {
    // Best-effort rollback of the orphan person. If this fails too,
    // the user sees the error but ends up with a floating person they
    // can clean up from the UI.
    await db.from("persons").delete().eq("id", newPersonId).eq("tree_id", treeId);
    return {
      ok: false,
      error: linkResult.error === "self_loop" ? "validation" : linkResult.error,
      message: linkResult.message,
    };
  }

  revalidateTag(`dashboard:${treeId}`);
  const row = created as unknown as {
    name: string | null;
    first_name: string | null;
    surname: string | null;
    gender: string | null;
    updated_at: string | null;
  };
  return {
    ok: true,
    newPersonId,
    ...(explained?.discussionId ? {discussionId:explained.discussionId}: {}),
    person: {
      id: newPersonId,
      name: row.name ?? name,
      firstName: row.first_name ?? firstName,
      surname: row.surname ?? surname,
      gender: (row.gender as "M" | "V" | "X" | null) ?? newPerson.gender,
      updatedAt: row.updated_at ?? "",
    },
  };
}

// ─── Person avatar ─────────────────────────────────────────────────────

export type AvatarUploadResult =
  | { ok: true; avatarPath: string }
  | { ok: false; error: "validation" | "forbidden" | "unknown"; message: string };

export async function uploadPersonAvatar(
  treeId: string,
  personId: string,
  formData: FormData
): Promise<AvatarUploadResult> {
  const file = formData.get("file") as File | null;
  if (!file || file.size === 0) {
    return { ok: false, error: "validation", message: "No file provided." };
  }
  if (file.size > 5 * 1024 * 1024) {
    return { ok: false, error: "validation", message: "File too large (max 5 MB)." };
  }
  const allowed = ["image/jpeg", "image/png", "image/webp"];
  if (!allowed.includes(file.type)) {
    return { ok: false, error: "validation", message: "Only JPEG, PNG, or WebP images are allowed." };
  }

  const ext = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
  // Timestamped filename so every upload is a unique URL. Fixes two
  // problems with a stable `avatar.{ext}` name: (a) browser/CDN cache
  // keeps serving the previous image on replace, (b) switching format
  // (jpg → png) leaves the old file as a bucket orphan because the
  // path reference changes.
  const storagePath = `${treeId}/${personId}/avatar-${Date.now()}.${ext}`;

  const db = await createSupabaseServerClient();

  // Read the previous avatar_path so we can delete it after the new
  // file is in place — keeps the bucket from collecting orphans.
  const { data: prev } = await db
    .from("persons")
    .select("avatar_path")
    .eq("id", personId)
    .eq("tree_id", treeId)
    .maybeSingle();
  const previousPath = (prev?.avatar_path as string | null | undefined) ?? null;

  const bytes = await file.arrayBuffer();
  const { error: uploadErr } = await db.storage
    .from("person-avatars")
    .upload(storagePath, bytes, { contentType: file.type, upsert: true });

  if (uploadErr) {
    if ((uploadErr as { statusCode?: string }).statusCode === "403") {
      return { ok: false, error: "forbidden", message: "You don't have permission to upload photos for this tree." };
    }
    return { ok: false, error: "unknown", message: uploadErr.message };
  }

  const { error: updateErr } = await db
    .from("persons")
    .update({ avatar_path: storagePath })
    .eq("id", personId)
    .eq("tree_id", treeId);

  if (updateErr) {
    return { ok: false, error: "unknown", message: updateErr.message };
  }

  // Best-effort cleanup of the previous file. If this fails the user
  // just has a stale orphan in the bucket — the DB/UI already points
  // at the new path, so correctness is unaffected.
  if (previousPath && previousPath !== storagePath) {
    await db.storage.from("person-avatars").remove([previousPath]);
  }

  return { ok: true, avatarPath: storagePath };
}

export type AvatarDeleteResult =
  | { ok: true }
  | { ok: false; error: "forbidden" | "unknown"; message: string };

export async function deletePersonAvatar(
  treeId: string,
  personId: string,
  avatarPath: string
): Promise<AvatarDeleteResult> {
  const db = await createSupabaseServerClient();

  const { error: removeErr } = await db.storage
    .from("person-avatars")
    .remove([avatarPath]);

  if (removeErr) {
    return { ok: false, error: "unknown", message: removeErr.message };
  }

  const { error: updateErr } = await db
    .from("persons")
    .update({ avatar_path: null })
    .eq("id", personId)
    .eq("tree_id", treeId);

  if (updateErr) {
    return { ok: false, error: "unknown", message: updateErr.message };
  }

  return { ok: true };
}

// ─── Life events (CRUD) ───────────────────────────────────────────────
//
// Edits attach to the person whose drawer is open. The form has one
// freetext "place" field — resolvePlace() converts it into either a
// `place_id` (when an existing tree-scoped places row matches by name)
// or a `place_text` fallback. Date inputs are the raw Haza-encoded
// strings; the BEFORE INSERT/UPDATE trigger from migration 0023 decodes
// them on write, so we never compute event_date client-side.
//
// No revalidateTag — life events aren't cached in any of the existing
// tags. The drawer fetches via /api/persons/[id]/events with cache:
// "no-store" and patches its local array on a successful mutation.

export interface LifeEventEdits {
  // Kept in lockstep with the event_kind enum (migrations 0023 + 0046)
  // and LIFE_EVENT_KIND_ENUM in lib/validation/schemas.ts, which is what
  // actually validates the value on the way in.
  kind:
    | "baptism"
    | "burial"
    | "cremation"
    | "profession"
    | "residence"
    | "marriage_banns"
    | "church_wedding"
    | "divorce"
    | "witness_baptism"
    | "marriage_witness"
    | "stillborn"
    | "death_circumstance"
    | "alias"
    | "origin"
    | "other";
  eventDateRaw: string;
  eventDateEndRaw: string;
  // Single freetext place input from the form. Server resolves it
  // to (place_id, place_text) at write time — see resolvePlace below.
  placeText: string;
  profession: string;
  residence: string;
  area: string;
  houseNumber: string;
  specification: string;
  ageAtEvent: number | null;
  isPrimary: boolean;
  info: string;
}

// Shape returned to the client for a freshly-created or freshly-updated
// row. Mirrors the get_person_events RPC payload so the drawer can
// patch its local events array without a re-fetch.
export interface LifeEventRow {
  id: string;
  personId: string | null;
  kind: string;
  eventDate: string | null;
  eventDateRaw: string | null;
  eventDateEnd: string | null;
  eventDateEndRaw: string | null;
  placeId: string | null;
  placeName: string | null;
  placeText: string | null;
  area: string | null;
  houseNumber: string | null;
  profession: string | null;
  residence: string | null;
  specification: string | null;
  ageAtEvent: number | null;
  isPrimary: boolean | null;
  info: string | null;
  updatedAt: string;
}

type DbWritablePayload = {
  kind: LifeEventEdits["kind"];
  event_date_raw: string | null;
  event_date_end_raw: string | null;
  place_id: string | null;
  place_text: string;
  profession: string;
  residence: string;
  area: string;
  house_number: string;
  specification: string;
  age_at_event: number | null;
  is_primary: boolean;
  info: string;
};


async function buildWritePayload(
  db: SupabaseClient,
  treeId: string,
  edits: LifeEventEdits
): Promise<DbWritablePayload> {
  const { place_id, place_text } = await resolvePlace(db, treeId, edits.placeText);
  return {
    kind: edits.kind,
    event_date_raw: edits.eventDateRaw.trim() || null,
    event_date_end_raw: edits.eventDateEndRaw.trim() || null,
    place_id,
    place_text,
    profession: edits.profession.trim(),
    residence: edits.residence.trim(),
    area: edits.area.trim(),
    house_number: edits.houseNumber.trim(),
    specification: edits.specification.trim(),
    age_at_event: edits.ageAtEvent,
    is_primary: edits.isPrimary,
    info: edits.info.trim(),
  };
}

// After every write we re-read the row through the same join the read
// path uses, so the client gets a payload identical in shape to
// get_person_events. Keeps the drawer's local patch logic simple.
async function readLifeEventRow(
  db: SupabaseClient,
  eventId: string
): Promise<LifeEventRow | null> {
  const { data } = await db
    .from("life_events")
    .select(
      `id, person_id, kind, event_date, event_date_raw, event_date_end,
       event_date_end_raw, place_id, place_text, area, house_number,
       profession, residence, specification, age_at_event, is_primary,
       info, updated_at, places:place_id ( name )`
    )
    .eq("id", eventId)
    .maybeSingle();
  if (!data) return null;
  const row = data as Record<string, unknown> & {
    places: { name: string } | { name: string }[] | null;
  };
  const placesField = row.places;
  const placeName = Array.isArray(placesField)
    ? placesField[0]?.name ?? null
    : placesField?.name ?? null;
  const nullIfEmpty = (v: unknown): string | null => {
    const s = typeof v === "string" ? v : "";
    return s === "" ? null : s;
  };
  return {
    id: row.id as string,
    personId: (row.person_id as string | null) ?? null,
    kind: row.kind as string,
    eventDate: (row.event_date as string | null) ?? null,
    eventDateRaw: (row.event_date_raw as string | null) ?? null,
    eventDateEnd: (row.event_date_end as string | null) ?? null,
    eventDateEndRaw: (row.event_date_end_raw as string | null) ?? null,
    placeId: (row.place_id as string | null) ?? null,
    placeName,
    placeText: nullIfEmpty(row.place_text),
    area: nullIfEmpty(row.area),
    houseNumber: nullIfEmpty(row.house_number),
    profession: nullIfEmpty(row.profession),
    residence: nullIfEmpty(row.residence),
    specification: nullIfEmpty(row.specification),
    ageAtEvent: (row.age_at_event as number | null) ?? null,
    isPrimary: (row.is_primary as boolean | null) ?? null,
    info: nullIfEmpty(row.info),
    updatedAt: row.updated_at as string,
  };
}

export type CreateLifeEventResult =
  | { ok: true; event: LifeEventRow }
  | {
      ok: false;
      error: "validation" | "forbidden" | "unknown";
      message: string;
    };

export async function createLifeEvent(
  treeId: string,
  personId: string,
  edits: LifeEventEdits,
  explanation?: Explanation
): Promise<CreateLifeEventResult> {
  const parsed = LifeEventEditsSchema.safeParse(edits);
  if (!parsed.success) {
    return {
      ok: false,
      error: "validation",
      message: parsed.error.issues[0].message,
    };
  }

  const db = (await createSupabaseServerClient()) as unknown as SupabaseClient;
  const writable = await buildWritePayload(db, treeId, edits);

  const explained = explanation ? await explainedMutation(db,treeId,"event.insert",{personId,patch:writable},explanation) : null;
  const plainResult = explained ? null : await db
    .from("life_events")
    .insert({ ...writable, tree_id: treeId, person_id: personId })
    .select("id")
    .single();
  const data = explained ? explained.data?.[0] : plainResult?.data;
  const error = explained ? explained.error : plainResult?.error;

  if (error) {
    if (error.code === "42501") {
      return {
        ok: false,
        error: "forbidden",
        message: "You don't have permission to edit this tree.",
      };
    }
    logger.error({ err: error, treeId, personId }, "createLifeEvent failed");
    return { ok: false, error: "unknown", message: error.message };
  }

  const row = await readLifeEventRow(db, (data as { id: string }).id);
  if (!row) {
    return {
      ok: false,
      error: "unknown",
      message: "Created event but couldn't read it back.",
    };
  }
  return { ok: true, event: row };
}

export type UpdateLifeEventResult =
  | { ok: true; event: LifeEventRow }
  | {
      ok: false;
      error: "validation" | "conflict" | "forbidden" | "unknown";
      message: string;
    };

export async function updateLifeEvent(
  treeId: string,
  eventId: string,
  expectedUpdatedAt: string,
  edits: LifeEventEdits,
  explanation?: Explanation
): Promise<UpdateLifeEventResult> {
  const parsed = LifeEventEditsSchema.safeParse(edits);
  if (!parsed.success) {
    return {
      ok: false,
      error: "validation",
      message: parsed.error.issues[0].message,
    };
  }

  const db = (await createSupabaseServerClient()) as unknown as SupabaseClient;
  const writable = await buildWritePayload(db, treeId, edits);

  const explained = explanation ? await explainedMutation(db,treeId,"event.update",{id:eventId,expectedUpdatedAt,patch:writable},explanation) : null;
  const plainResult = explained ? null : await db
    .from("life_events")
    .update(writable)
    .eq("id", eventId)
    .eq("tree_id", treeId)
    .eq("updated_at", expectedUpdatedAt)
    .select("id")
    .maybeSingle();
  const updated = explained ? explained.data?.[0] : plainResult?.data;
  const error = explained ? explained.error : plainResult?.error;

  if (error) {
    logger.error({ err: error, treeId, eventId }, "updateLifeEvent failed");
    return { ok: false, error: "unknown", message: error.message };
  }

  if (!updated) {
    // Either the row changed under us or RLS hid it. Distinguish via a
    // direct select — same idiom as updatePerson.
    const { data: exists } = await db
      .from("life_events")
      .select("updated_at")
      .eq("id", eventId)
      .eq("tree_id", treeId)
      .maybeSingle();
    if (!exists) {
      return {
        ok: false,
        error: "forbidden",
        message: "You don't have permission to edit this event.",
      };
    }
    return {
      ok: false,
      error: "conflict",
      message:
        "Someone else saved changes while you were editing. Reload to see the latest version.",
    };
  }

  const row = await readLifeEventRow(db, eventId);
  if (!row) {
    return {
      ok: false,
      error: "unknown",
      message: "Updated event but couldn't read it back.",
    };
  }
  return { ok: true, event: row };
}

export type DeleteLifeEventResult =
  | { ok: true }
  | {
      ok: false;
      error: "forbidden" | "not_found" | "unknown";
      message: string;
    };

export async function deleteLifeEvent(
  treeId: string,
  eventId: string,
  explanation?: Explanation
): Promise<DeleteLifeEventResult> {
  const db = (await createSupabaseServerClient()) as unknown as SupabaseClient;

  const explained = explanation ? await explainedMutation(db,treeId,"event.delete",{id:eventId},explanation) : null;
  const { error, count } = explained ?? await db
    .from("life_events")
    .delete({ count: "exact" })
    .eq("id", eventId)
    .eq("tree_id", treeId);

  if (error) {
    if (error.code === "42501") {
      return {
        ok: false,
        error: "forbidden",
        message: "You don't have permission to delete this event.",
      };
    }
    return { ok: false, error: "unknown", message: error.message };
  }
  if ((count ?? 0) === 0) {
    return {
      ok: false,
      error: "not_found",
      message: "That event no longer exists. Reload to see the latest.",
    };
  }
  return { ok: true };
}

// ─── Medical conditions ─────────────────────────────────────────────
//
// Clone of the life-event trio above. Unlike life events this is
// purely user-entered data — no place FK, no source_id, no decode
// trigger — so the write path is a straight Zod-validated passthrough.

export interface MedicalConditionEdits {
  category: MedicalCategory;
  conditionName: string;
  onsetAge: number | null;
  onsetDate: string;
  notes: string;
}

export interface MedicalConditionRow {
  id: string;
  category: string;
  conditionName: string;
  onsetAge: number | null;
  onsetDate: string | null;
  notes: string | null;
  updatedAt: string;
}

async function readMedicalConditionRow(
  db: SupabaseClient,
  id: string
): Promise<MedicalConditionRow | null> {
  const { data } = await db
    .from("medical_conditions")
    .select("id, category, condition_name, onset_age, onset_date, notes, updated_at")
    .eq("id", id)
    .maybeSingle();
  if (!data) return null;
  const row = data as Record<string, unknown>;
  const nullIfEmpty = (v: unknown): string | null => {
    const s = typeof v === "string" ? v : "";
    return s === "" ? null : s;
  };
  return {
    id: row.id as string,
    category: row.category as string,
    conditionName: row.condition_name as string,
    onsetAge: (row.onset_age as number | null) ?? null,
    onsetDate: nullIfEmpty(row.onset_date),
    notes: nullIfEmpty(row.notes),
    updatedAt: row.updated_at as string,
  };
}

/**
 * Every medical mutation asks this before touching the database.
 *
 * Not defence in depth — a correctness requirement. Migration 0051 puts
 * RESTRICTIVE policies on the medical tables, and a restrictive USING
 * clause FILTERS rows out of an UPDATE or DELETE rather than raising:
 * the statement reports 0 rows and no error. The zero-row branches below
 * then probe with a SELECT to tell "already gone" from "not allowed" —
 * and the same policy empties that probe too, so they conclude
 * `not_found`, which the drawer treats as success and uses to drop the
 * row from the screen.
 *
 * The result: someone deletes a diagnosis, watches it disappear, is told
 * it worked — and the row is still in the database. deleteMedicalCondition
 * names that exact outcome as the thing its probe exists to prevent.
 *
 * Asking here makes the failure loud and early, with somewhere to go.
 * Non-fresh: reading and editing conditions is ordinary work for whoever
 * can see them; the 15-minute rule is for opening the documents
 * themselves and for destructive tree operations.
 */
async function requireMedicalStepUp(
  db: SupabaseClient,
  treeId: string
): Promise<{ ok: true } | { ok: false; message: string; redirectTo?: string }> {
  const { requireMfaStepUp } = await import("@/lib/auth/mfa-stepup");
  const mfa = await requireMfaStepUp(db, {
    next: `/t/${treeId}/tree`,
  });
  return mfa.ok
    ? { ok: true }
    : { ok: false, message: mfa.message, redirectTo: mfa.redirectTo };
}

export type CreateMedicalConditionResult =
  | { ok: true; condition: MedicalConditionRow }
  | {
      ok: false;
      error: "validation" | "forbidden" | "mfa_verify" | "unknown";
      message: string;
      redirectTo?: string;
    };

export async function createMedicalCondition(
  treeId: string,
  personId: string,
  edits: MedicalConditionEdits
): Promise<CreateMedicalConditionResult> {
  const parsed = MedicalConditionEditsSchema.safeParse(edits);
  if (!parsed.success) {
    return {
      ok: false,
      error: "validation",
      message: parsed.error.issues[0].message,
    };
  }

  const db = (await createSupabaseServerClient()) as unknown as SupabaseClient;

  const mfa = await requireMedicalStepUp(db, treeId);
  if (!mfa.ok) {
    return {
      ok: false,
      error: "mfa_verify",
      message: mfa.message,
      redirectTo: mfa.redirectTo,
    };
  }

  const writable = {
    category: parsed.data.category,
    condition_name: parsed.data.conditionName.trim(),
    onset_age: parsed.data.onsetAge,
    onset_date: parsed.data.onsetDate.trim() || null,
    notes: parsed.data.notes.trim(),
  };

  const { data, error } = await db
    .from("medical_conditions")
    .insert({ ...writable, tree_id: treeId, person_id: personId })
    .select("id")
    .single();

  if (error) {
    if (error.code === "42501") {
      return {
        ok: false,
        error: "forbidden",
        message: "You don't have permission to edit this tree.",
      };
    }
    logger.error({ err: error, treeId, personId }, "createMedicalCondition failed");
    return { ok: false, error: "unknown", message: error.message };
  }

  const row = await readMedicalConditionRow(db, (data as { id: string }).id);
  if (!row) {
    return {
      ok: false,
      error: "unknown",
      message: "Created condition but couldn't read it back.",
    };
  }
  return { ok: true, condition: row };
}

export type UpdateMedicalConditionResult =
  | { ok: true; condition: MedicalConditionRow }
  | {
      ok: false;
      error:
        | "validation"
        | "conflict"
        | "not_found"
        | "forbidden"
        | "mfa_verify"
        | "unknown";
      message: string;
      redirectTo?: string;
    };

export async function updateMedicalCondition(
  treeId: string,
  conditionId: string,
  expectedUpdatedAt: string,
  edits: MedicalConditionEdits
): Promise<UpdateMedicalConditionResult> {
  const parsed = MedicalConditionEditsSchema.safeParse(edits);
  if (!parsed.success) {
    return {
      ok: false,
      error: "validation",
      message: parsed.error.issues[0].message,
    };
  }

  const db = (await createSupabaseServerClient()) as unknown as SupabaseClient;

  const mfa = await requireMedicalStepUp(db, treeId);
  if (!mfa.ok) {
    return {
      ok: false,
      error: "mfa_verify",
      message: mfa.message,
      redirectTo: mfa.redirectTo,
    };
  }

  const writable = {
    category: parsed.data.category,
    condition_name: parsed.data.conditionName.trim(),
    onset_age: parsed.data.onsetAge,
    onset_date: parsed.data.onsetDate.trim() || null,
    notes: parsed.data.notes.trim(),
  };

  const { data: updated, error } = await db
    .from("medical_conditions")
    .update(writable)
    .eq("id", conditionId)
    .eq("tree_id", treeId)
    .eq("updated_at", expectedUpdatedAt)
    .select("id")
    .maybeSingle();

  if (error) {
    logger.error({ err: error, treeId, conditionId }, "updateMedicalCondition failed");
    return { ok: false, error: "unknown", message: error.message };
  }

  if (!updated) {
    // Zero rows matched. Three different causes, and they need three
    // different messages:
    //   * the row is gone       → not_found
    //   * the row is there but the caller is a viewer → forbidden
    //     (RLS's write USING clause filters it out of the UPDATE while
    //     the select policy still shows it, so an existence probe alone
    //     can't tell this apart from a stale timestamp)
    //   * the row is there and the caller may write → conflict
    const { data: exists } = await db
      .from("medical_conditions")
      .select("updated_at")
      .eq("id", conditionId)
      .eq("tree_id", treeId)
      .maybeSingle();
    if (!exists) {
      return {
        ok: false,
        error: "not_found",
        message: "That condition no longer exists. Reload to see the latest.",
      };
    }
    const { data: canWrite, error: roleError } = await db.rpc("can_write_tree", {
      t: treeId,
    });
    // Only a definitive `false` means forbidden. If the probe itself
    // failed we can't tell, and guessing "forbidden" would accuse an
    // editor of lacking permission and strand them in a stale form —
    // conflict at least prompts the refetch that recovers.
    if (roleError) {
      logger.error({ err: roleError, treeId, conditionId }, "can_write_tree probe failed");
    } else if (canWrite !== true) {
      return {
        ok: false,
        error: "forbidden",
        message: "You don't have permission to edit this condition.",
      };
    }
    return {
      ok: false,
      error: "conflict",
      message:
        "Someone else saved changes while you were editing. Reload to see the latest version.",
    };
  }

  const row = await readMedicalConditionRow(db, conditionId);
  if (!row) {
    return {
      ok: false,
      error: "unknown",
      message: "Updated condition but couldn't read it back.",
    };
  }
  return { ok: true, condition: row };
}

export type DeleteMedicalConditionResult =
  | { ok: true }
  | {
      ok: false;
      error: "forbidden" | "not_found" | "conflict" | "mfa_verify" | "unknown";
      message: string;
      redirectTo?: string;
    };

export async function deleteMedicalCondition(
  treeId: string,
  conditionId: string
): Promise<DeleteMedicalConditionResult> {
  const db = (await createSupabaseServerClient()) as unknown as SupabaseClient;

  const mfa = await requireMedicalStepUp(db, treeId);
  if (!mfa.ok) {
    return {
      ok: false,
      error: "mfa_verify",
      message: mfa.message,
      redirectTo: mfa.redirectTo,
    };
  }

  const { error, count } = await db
    .from("medical_conditions")
    .delete({ count: "exact" })
    .eq("id", conditionId)
    .eq("tree_id", treeId);

  if (error) {
    if (error.code === "42501") {
      return {
        ok: false,
        error: "forbidden",
        message: "You don't have permission to delete this condition.",
      };
    }
    // The 0049 trigger refuses to let the composite FK cascade take
    // attached documents down with the condition. The caller may well be
    // an editor who cannot see that those documents exist, so the client
    // renders a neutral i18n message rather than this string — it is here
    // for logs, not for the drawer.
    if (
      error.code === "P0001" &&
      (error.message ?? "").includes("condition_has_documents")
    ) {
      return {
        ok: false,
        error: "conflict",
        message:
          "This condition has documents attached. Remove them first, or ask an admin.",
      };
    }
    return { ok: false, error: "unknown", message: error.message };
  }
  if ((count ?? 0) === 0) {
    // A viewer's DELETE is filtered out by the write policy's USING
    // clause and reports 0 rows with no error — indistinguishable from
    // "already gone" unless we look. The row still being selectable
    // means it exists and we simply weren't allowed to remove it.
    // Reporting not_found here would be worse than a wrong message: the
    // caller treats it as success and drops the row from the UI while it
    // is still in the database.
    const { data: exists } = await db
      .from("medical_conditions")
      .select("id")
      .eq("id", conditionId)
      .eq("tree_id", treeId)
      .maybeSingle();
    if (exists) {
      return {
        ok: false,
        error: "forbidden",
        message: "You don't have permission to delete this condition.",
      };
    }
    return {
      ok: false,
      error: "not_found",
      message: "That condition no longer exists. Reload to see the latest.",
    };
  }
  return { ok: true };
}

// ─── Person photos (gallery) ──────────────────────────────────────────
//
// The avatar trio above owns exactly one image per person, stored as a
// column. This owns many, stored as rows in person_photos (0048) with
// the bytes in the private `person-photos` bucket.
//
// The bucket is never read directly by the browser — /api/photos signs a
// short-lived URL after checking the caller may see the person. Uploads
// and deletes here go through the *user* client on purpose: the storage
// policies from 0048 are what actually enforce role and visibility, so
// reaching for the service role would silently disable them.

export interface PersonPhotoEdits {
  caption: string;
  dateTaken: string;
}

export interface PersonPhotoRow {
  id: string;
  storagePath: string;
  /** The colourised derivative (0068), or null. Never replaces the original. */
  colorPath: string | null;
  mimeType: string;
  caption: string | null;
  dateTaken: string | null;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

const PHOTO_BUCKET = "person-photos";
const MODEL_BUCKET = "person-models";
const PHOTO_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
const PHOTO_MAX_BYTES = 5 * 1024 * 1024;
const UUID_RE = /^[0-9a-f-]{36}$/i;

async function readPersonPhotoRow(
  db: SupabaseClient,
  id: string
): Promise<PersonPhotoRow | null> {
  const { data } = await db
    .from("person_photos")
    .select(
      "id, storage_path, color_path, mime_type, caption, date_taken, sort_order, created_at, updated_at"
    )
    .eq("id", id)
    .maybeSingle();
  if (!data) return null;
  const row = data as Record<string, unknown>;
  const nullIfEmpty = (v: unknown): string | null => {
    const s = typeof v === "string" ? v : "";
    return s === "" ? null : s;
  };
  return {
    id: row.id as string,
    storagePath: row.storage_path as string,
    colorPath: nullIfEmpty(row.color_path),
    mimeType: row.mime_type as string,
    caption: nullIfEmpty(row.caption),
    dateTaken: nullIfEmpty(row.date_taken),
    sortOrder: (row.sort_order as number | null) ?? 0,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  };
}

export type UploadPersonPhotoResult =
  | { ok: true; photo: PersonPhotoRow }
  | {
      ok: false;
      error: "validation" | "forbidden" | "rate_limited" | "unknown";
      message: string;
    };

export async function uploadPersonPhoto(
  treeId: string,
  personId: string,
  formData: FormData
): Promise<UploadPersonPhotoResult> {
  // Both ids are interpolated into the storage key below, and both are
  // client-controlled. A non-uuid makes the storage policies evaluate
  // 'foo'::uuid and raise 22P02, which surfaces as a 500 carrying a raw
  // Postgres error; the two read routes already validate, so this does.
  if (!UUID_RE.test(treeId) || !UUID_RE.test(personId)) {
    return { ok: false, error: "validation", message: "Invalid tree or person id." };
  }

  const file = formData.get("file") as File | null;
  if (!file || file.size === 0) {
    return { ok: false, error: "validation", message: "No file provided." };
  }
  if (file.size > PHOTO_MAX_BYTES) {
    return { ok: false, error: "validation", message: "File too large (max 5 MB)." };
  }
  if (!(PHOTO_MIME_TYPES as readonly string[]).includes(file.type)) {
    return {
      ok: false,
      error: "validation",
      message: "Only JPEG, PNG, or WebP images are allowed.",
    };
  }

  const parsed = PersonPhotoEditsSchema.safeParse({
    caption: String(formData.get("caption") ?? ""),
    dateTaken: String(formData.get("dateTaken") ?? ""),
  });
  if (!parsed.success) {
    return { ok: false, error: "validation", message: parsed.error.issues[0].message };
  }

  const db = (await createSupabaseServerClient()) as unknown as SupabaseClient;

  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) {
    return { ok: false, error: "forbidden", message: "You must be signed in." };
  }
  const { success: rlOk } = await photoUploadRateLimit.limit(user.id);
  if (!rlOk) {
    return {
      ok: false,
      error: "rate_limited",
      message: "Too many uploads in a row. Wait a minute and try again.",
    };
  }

  const ext =
    file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
  // Timestamp for rough chronology in a bucket listing, random suffix so
  // two uploads inside the same millisecond can't collide on the unique
  // index and lose one of the two files.
  const storagePath = `${treeId}/${personId}/photo-${Date.now()}-${crypto
    .randomUUID()
    .slice(0, 8)}.${ext}`;

  // Append to the end of the gallery. Reading the max separately races
  // with a concurrent upload, but sort_order is a hint, not a key: a tie
  // just means the two photos fall back to created_at ordering.
  const { data: last } = await db
    .from("person_photos")
    .select("sort_order")
    .eq("tree_id", treeId)
    .eq("person_id", personId)
    .order("sort_order", { ascending: false })
    .limit(1)
    .maybeSingle();
  const nextSort = ((last as { sort_order?: number } | null)?.sort_order ?? -1) + 1;

  const bytes = await file.arrayBuffer();
  const { error: uploadErr } = await db.storage
    .from(PHOTO_BUCKET)
    .upload(storagePath, bytes, { contentType: file.type, upsert: false });

  if (uploadErr) {
    if ((uploadErr as { statusCode?: string }).statusCode === "403") {
      return {
        ok: false,
        error: "forbidden",
        message: "You don't have permission to add photos for this person.",
      };
    }
    logger.error({ err: uploadErr, treeId, personId }, "uploadPersonPhoto storage failed");
    return { ok: false, error: "unknown", message: uploadErr.message };
  }

  const { data: inserted, error: insertErr } = await db
    .from("person_photos")
    .insert({
      tree_id: treeId,
      person_id: personId,
      storage_path: storagePath,
      mime_type: file.type,
      caption: parsed.data.caption.trim(),
      date_taken: parsed.data.dateTaken.trim(),
      sort_order: nextSort,
    })
    .select("id")
    .single();

  if (insertErr) {
    // The bytes are already up. Without this the bucket collects files
    // nothing references and nothing can ever reach — invisible, but
    // still counted against storage. Log a failed cleanup: an orphan
    // with no log line is one nobody can ever go looking for.
    const { error: cleanupErr } = await db.storage.from(PHOTO_BUCKET).remove([storagePath]);
    if (cleanupErr) {
      logger.error(
        { err: cleanupErr, treeId, personId, storagePath },
        "uploadPersonPhoto rollback left an orphaned object"
      );
    }
    if (insertErr.code === "42501") {
      return {
        ok: false,
        error: "forbidden",
        message: "You don't have permission to add photos for this person.",
      };
    }
    logger.error({ err: insertErr, treeId, personId }, "uploadPersonPhoto insert failed");
    return { ok: false, error: "unknown", message: insertErr.message };
  }

  const row = await readPersonPhotoRow(db, (inserted as { id: string }).id);
  if (!row) {
    return {
      ok: false,
      error: "unknown",
      message: "Uploaded the photo but couldn't read it back.",
    };
  }
  return { ok: true, photo: row };
}

export type UpdatePersonPhotoResult =
  | { ok: true; photo: PersonPhotoRow }
  | {
      ok: false;
      error: "validation" | "conflict" | "not_found" | "forbidden" | "unknown";
      message: string;
    };

export async function updatePersonPhoto(
  treeId: string,
  photoId: string,
  expectedUpdatedAt: string,
  edits: PersonPhotoEdits
): Promise<UpdatePersonPhotoResult> {
  const parsed = PersonPhotoEditsSchema.safeParse(edits);
  if (!parsed.success) {
    return { ok: false, error: "validation", message: parsed.error.issues[0].message };
  }

  const db = (await createSupabaseServerClient()) as unknown as SupabaseClient;

  const { data: updated, error } = await db
    .from("person_photos")
    .update({
      caption: parsed.data.caption.trim(),
      date_taken: parsed.data.dateTaken.trim(),
    })
    .eq("id", photoId)
    .eq("tree_id", treeId)
    .eq("updated_at", expectedUpdatedAt)
    .select("id")
    .maybeSingle();

  if (error) {
    logger.error({ err: error, treeId, photoId }, "updatePersonPhoto failed");
    return { ok: false, error: "unknown", message: error.message };
  }

  if (!updated) {
    // Same three-way triage as updateMedicalCondition: gone, not
    // allowed, or beaten to it by another tab.
    const { data: exists } = await db
      .from("person_photos")
      .select("updated_at")
      .eq("id", photoId)
      .eq("tree_id", treeId)
      .maybeSingle();
    if (!exists) {
      return {
        ok: false,
        error: "not_found",
        message: "That photo no longer exists. Reload to see the latest.",
      };
    }
    const { data: canWrite, error: roleError } = await db.rpc("can_write_tree", {
      t: treeId,
    });
    if (roleError) {
      logger.error({ err: roleError, treeId, photoId }, "can_write_tree probe failed");
    } else if (canWrite !== true) {
      return {
        ok: false,
        error: "forbidden",
        message: "You don't have permission to edit this photo.",
      };
    }
    return {
      ok: false,
      error: "conflict",
      message:
        "Someone else saved changes while you were editing. Reload to see the latest version.",
    };
  }

  const row = await readPersonPhotoRow(db, photoId);
  if (!row) {
    return {
      ok: false,
      error: "unknown",
      message: "Updated the photo but couldn't read it back.",
    };
  }
  return { ok: true, photo: row };
}

export type DeletePersonPhotoResult =
  | { ok: true }
  | { ok: false; error: "forbidden" | "not_found" | "unknown"; message: string };

export async function deletePersonPhoto(
  treeId: string,
  photoId: string
): Promise<DeletePersonPhotoResult> {
  const db = (await createSupabaseServerClient()) as unknown as SupabaseClient;

  // Read the paths before the row is gone — it's the only record of which
  // objects belong to this photo. Both of them: a colourised derivative
  // (0068) has no row of its own, so the moment this one goes there is
  // nothing left that knows the second object exists.
  const { data: existing } = await db
    .from("person_photos")
    .select("storage_path, color_path")
    .eq("id", photoId)
    .eq("tree_id", treeId)
    .maybeSingle();
  const existingRow = existing as
    | { storage_path?: string; color_path?: string | null }
    | null;
  const doomedPaths = [existingRow?.storage_path, existingRow?.color_path].filter(
    (p): p is string => typeof p === "string" && p.length > 0
  );

  const { error, count } = await db
    .from("person_photos")
    .delete({ count: "exact" })
    .eq("id", photoId)
    .eq("tree_id", treeId);

  if (error) {
    if (error.code === "42501") {
      return {
        ok: false,
        error: "forbidden",
        message: "You don't have permission to delete this photo.",
      };
    }
    return { ok: false, error: "unknown", message: error.message };
  }
  if ((count ?? 0) === 0) {
    // A viewer's DELETE is filtered out by the write policy and reports
    // 0 rows with no error. Reporting not_found would be worse than a
    // wrong message: the caller treats it as success and drops the photo
    // from the grid while it is still in the database.
    const { data: stillThere } = await db
      .from("person_photos")
      .select("id")
      .eq("id", photoId)
      .eq("tree_id", treeId)
      .maybeSingle();
    if (stillThere) {
      return {
        ok: false,
        error: "forbidden",
        message: "You don't have permission to delete this photo.",
      };
    }
    return {
      ok: false,
      error: "not_found",
      message: "That photo no longer exists. Reload to see the latest.",
    };
  }

  // Row first, file second, never the reverse: a failed remove leaves an
  // unreferenced object (invisible, costs a little storage), while a
  // failed row delete after a successful remove would leave a gallery
  // entry pointing at nothing — a permanent broken tile.
  if (doomedPaths.length > 0) {
    const { error: removeErr } = await db.storage.from(PHOTO_BUCKET).remove(doomedPaths);
    if (removeErr) {
      logger.error({ err: removeErr, treeId, photoId }, "deletePersonPhoto storage remove failed");
    }
  }

  return { ok: true };
}

export type ReorderPersonPhotosResult =
  | { ok: true }
  | { ok: false; error: "validation" | "forbidden" | "unknown"; message: string };

export async function reorderPersonPhotos(
  treeId: string,
  personId: string,
  orderedIds: string[]
): Promise<ReorderPersonPhotosResult> {
  if (!Array.isArray(orderedIds) || orderedIds.length === 0) {
    return { ok: false, error: "validation", message: "Nothing to reorder." };
  }
  if (orderedIds.length > 500) {
    return { ok: false, error: "validation", message: "Too many photos in one reorder." };
  }
  if (new Set(orderedIds).size !== orderedIds.length) {
    return { ok: false, error: "validation", message: "Duplicate photo in the new order." };
  }

  const db = (await createSupabaseServerClient()) as unknown as SupabaseClient;

  // One RPC, one statement. A loop of single-row PATCHes through
  // PostgREST has no transaction around it, so a failure partway leaves
  // half the gallery renumbered and half not — an order that is neither
  // the old one nor the requested one, with duplicate sort_order values
  // that then fall back to created_at. The RPC also reports how many
  // rows it touched, which is what distinguishes "done" from "RLS
  // filtered every row out".
  const { data: updated, error } = await db.rpc("reorder_person_photos", {
    p_tree_id: treeId,
    p_person_id: personId,
    p_ids: orderedIds,
  });

  if (error) {
    if (error.code === "42501") {
      return {
        ok: false,
        error: "forbidden",
        message: "You don't have permission to reorder these photos.",
      };
    }
    logger.error({ err: error, treeId, personId }, "reorderPersonPhotos failed");
    return { ok: false, error: "unknown", message: error.message };
  }

  // A viewer's UPDATE is filtered out by the write policy and reports
  // zero rows with no error. Returning ok there would leave the grid
  // showing an order the database never accepted.
  if ((updated as number | null) !== orderedIds.length) {
    return {
      ok: false,
      error: "forbidden",
      message: "You don't have permission to reorder these photos.",
    };
  }

  return { ok: true };
}

// ─── Medical documents (per-condition attachments) ────────────────────
//
// Files hanging off one medical condition — the diagnosis PDF under the
// ADHD row. The most sensitive thing the app stores, so this block is
// deliberately stricter than the photo trio above:
//
//   * Owner/admin only, enforced by RLS (0049) and by the storage
//     policies. Uploads and deletes go through the USER client so those
//     policies actually fire; the only service-role touches are the
//     download proxy and the trash paths, both of which document why.
//   * The bytes are AES-256-GCM sealed before they ever reach Supabase.
//     The bucket holds ciphertext; the key never leaves the server env.
//   * Original bytes, no compression. compressImageForUpload() is right
//     for a photo album and wrong for a medical record — a re-encoded
//     scan is a different document.

const MEDICAL_DOC_BUCKET = "medical-docs";

export interface MedicalDocumentEdits {
  title: string;
}

export interface MedicalDocumentRow {
  id: string;
  conditionId: string;
  fileName: string;
  title: string | null;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
  updatedAt: string;
}

async function readMedicalDocumentRow(
  db: SupabaseClient,
  id: string
): Promise<MedicalDocumentRow | null> {
  const { data } = await db
    .from("medical_documents")
    .select(
      "id, condition_id, file_name, title, mime_type, size_bytes, created_at, updated_at"
    )
    .eq("id", id)
    .maybeSingle();
  if (!data) return null;
  const row = data as Record<string, unknown>;
  const title = typeof row.title === "string" ? row.title : "";
  return {
    id: row.id as string,
    conditionId: row.condition_id as string,
    fileName: row.file_name as string,
    title: title === "" ? null : title,
    mimeType: row.mime_type as string,
    sizeBytes: (row.size_bytes as number | null) ?? 0,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  };
}

export type UploadMedicalDocumentResult =
  | { ok: true; document: MedicalDocumentRow }
  | {
      ok: false;
      error:
        | "validation"
        | "forbidden"
        | "rate_limited"
        | "mfa_verify"
        | "unknown";
      message: string;
      redirectTo?: string;
    };

export async function uploadMedicalDocument(
  treeId: string,
  personId: string,
  conditionId: string,
  formData: FormData
): Promise<UploadMedicalDocumentResult> {
  // treeId and personId are interpolated into the storage key, and all
  // three reach RLS as uuids. A non-uuid makes the storage policies
  // evaluate 'foo'::uuid and raise 22P02, surfacing as a 500 with a raw
  // Postgres error in it.
  if (
    !UUID_RE.test(treeId) ||
    !UUID_RE.test(personId) ||
    !UUID_RE.test(conditionId)
  ) {
    return {
      ok: false,
      error: "validation",
      message: "Invalid tree, person or condition id.",
    };
  }

  const file = formData.get("file") as File | null;
  if (!file || file.size === 0) {
    return { ok: false, error: "validation", message: "No file provided." };
  }

  const {
    MAX_DOCUMENT_BYTES,
    isAllowedDocumentMimeType,
    CURRENT_KEY_VERSION,
    getMedicalDocsKey,
    encryptMedicalDoc,
    sanitizeStoredFileName,
  } = await import("@/lib/crypto/medical-docs");

  if (file.size > MAX_DOCUMENT_BYTES) {
    return { ok: false, error: "validation", message: "File too large (max 4 MB)." };
  }
  if (!isAllowedDocumentMimeType(file.type)) {
    return {
      ok: false,
      error: "validation",
      message: "Only PDF, JPEG, PNG or WebP files are allowed.",
    };
  }

  const parsed = MedicalDocumentEditsSchema.safeParse({
    title: String(formData.get("title") ?? ""),
  });
  if (!parsed.success) {
    return {
      ok: false,
      error: "validation",
      message: parsed.error.issues[0].message,
    };
  }

  // The browser's file name is user data: it can contain slashes, control
  // characters, or 4 KB of padding. It never touches the storage key, but
  // it is stored and later echoed in a response header, so it is reduced
  // to something the DB CHECK will accept before it goes anywhere.
  const fileName = sanitizeStoredFileName(file.name ?? "");

  const db = (await createSupabaseServerClient()) as unknown as SupabaseClient;

  const mfa = await requireMedicalStepUp(db, treeId);
  if (!mfa.ok) {
    return {
      ok: false,
      error: "mfa_verify",
      message: mfa.message,
      redirectTo: mfa.redirectTo,
    };
  }

  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) {
    return { ok: false, error: "forbidden", message: "You must be signed in." };
  }
  const { success: rlOk } = await medicalDocUploadRateLimit.limit(user.id);
  if (!rlOk) {
    return {
      ok: false,
      error: "rate_limited",
      message: "Too many uploads in a row. Wait a minute and try again.",
    };
  }

  // Always .bin: the bucket only ever holds ciphertext, and an extension
  // advertising the plaintext type would tell anyone who could list the
  // bucket that this person has a scan rather than a letter.
  const storagePath = `${treeId}/${personId}/doc-${Date.now()}-${crypto
    .randomUUID()
    .slice(0, 8)}.bin`;

  // Key read and sealing happen before the upload, not after: an
  // unconfigured key throws, and failing here leaves nothing behind.
  // Doing it later would mean bytes in a bucket with no row.
  let sealed: Buffer;
  try {
    const key = getMedicalDocsKey(CURRENT_KEY_VERSION);
    sealed = encryptMedicalDoc(
      key,
      Buffer.from(await file.arrayBuffer()),
      storagePath
    );
  } catch (err) {
    logger.error({ err, treeId, personId }, "uploadMedicalDocument could not encrypt");
    return {
      ok: false,
      error: "unknown",
      message: "Document storage is not configured. Contact the tree owner.",
    };
  }

  const { error: uploadErr } = await db.storage
    .from(MEDICAL_DOC_BUCKET)
    .upload(storagePath, sealed, {
      contentType: "application/octet-stream",
      upsert: false,
    });

  if (uploadErr) {
    if ((uploadErr as { statusCode?: string }).statusCode === "403") {
      return {
        ok: false,
        error: "forbidden",
        message: "You don't have permission to add documents for this person.",
      };
    }
    logger.error(
      { err: uploadErr, treeId, personId },
      "uploadMedicalDocument storage failed"
    );
    return { ok: false, error: "unknown", message: uploadErr.message };
  }

  const { data: inserted, error: insertErr } = await db
    .from("medical_documents")
    .insert({
      tree_id: treeId,
      person_id: personId,
      condition_id: conditionId,
      storage_path: storagePath,
      file_name: fileName,
      title: parsed.data.title.trim(),
      mime_type: file.type,
      size_bytes: file.size,
      key_version: CURRENT_KEY_VERSION,
    })
    .select("id")
    .single();

  if (insertErr) {
    // The bytes are already up. An orphan here is worse than a photo
    // orphan: it is an encrypted blob nothing references, so nothing can
    // ever say whose medical record it was.
    const { error: cleanupErr } = await db.storage
      .from(MEDICAL_DOC_BUCKET)
      .remove([storagePath]);
    if (cleanupErr) {
      logger.error(
        { err: cleanupErr, treeId, personId, storagePath },
        "uploadMedicalDocument rollback left an orphaned object"
      );
    }
    if (insertErr.code === "42501") {
      return {
        ok: false,
        error: "forbidden",
        message: "You don't have permission to add documents for this person.",
      };
    }
    // 23503: the composite FK rejected the (condition, tree, person)
    // triple — the condition belongs to someone else, or is already gone.
    if (insertErr.code === "23503") {
      return {
        ok: false,
        error: "validation",
        message: "That condition no longer exists. Reload to see the latest.",
      };
    }
    logger.error(
      { err: insertErr, treeId, personId },
      "uploadMedicalDocument insert failed"
    );
    return { ok: false, error: "unknown", message: insertErr.message };
  }

  const row = await readMedicalDocumentRow(db, (inserted as { id: string }).id);
  if (!row) {
    return {
      ok: false,
      error: "unknown",
      message: "Uploaded the document but couldn't read it back.",
    };
  }
  return { ok: true, document: row };
}

export type UpdateMedicalDocumentResult =
  | { ok: true; document: MedicalDocumentRow }
  | {
      ok: false;
      error:
        | "validation"
        | "conflict"
        | "not_found"
        | "forbidden"
        | "mfa_verify"
        | "unknown";
      message: string;
      redirectTo?: string;
    };

export async function updateMedicalDocument(
  treeId: string,
  docId: string,
  expectedUpdatedAt: string,
  edits: MedicalDocumentEdits
): Promise<UpdateMedicalDocumentResult> {
  const parsed = MedicalDocumentEditsSchema.safeParse(edits);
  if (!parsed.success) {
    return {
      ok: false,
      error: "validation",
      message: parsed.error.issues[0].message,
    };
  }

  const db = (await createSupabaseServerClient()) as unknown as SupabaseClient;

  const mfa = await requireMedicalStepUp(db, treeId);
  if (!mfa.ok) {
    return {
      ok: false,
      error: "mfa_verify",
      message: mfa.message,
      redirectTo: mfa.redirectTo,
    };
  }

  const { data: updated, error } = await db
    .from("medical_documents")
    .update({ title: parsed.data.title.trim() })
    .eq("id", docId)
    .eq("tree_id", treeId)
    .eq("updated_at", expectedUpdatedAt)
    .select("id")
    .maybeSingle();

  if (error) {
    logger.error({ err: error, treeId, docId }, "updateMedicalDocument failed");
    return { ok: false, error: "unknown", message: error.message };
  }

  if (!updated) {
    // Same three-way triage as updatePersonPhoto, with one difference:
    // the role probe asks can_manage_privacy, not can_write_tree. An
    // editor cannot select the row either, so they land in the not_found
    // branch and learn nothing — which is the intended answer for them.
    const { data: exists } = await db
      .from("medical_documents")
      .select("updated_at")
      .eq("id", docId)
      .eq("tree_id", treeId)
      .maybeSingle();
    if (!exists) {
      return {
        ok: false,
        error: "not_found",
        message: "That document no longer exists. Reload to see the latest.",
      };
    }
    const { data: canManage, error: roleError } = await db.rpc(
      "can_manage_privacy",
      { t: treeId }
    );
    if (roleError) {
      logger.error(
        { err: roleError, treeId, docId },
        "can_manage_privacy probe failed"
      );
    } else if (canManage !== true) {
      return {
        ok: false,
        error: "forbidden",
        message: "You don't have permission to edit this document.",
      };
    }
    return {
      ok: false,
      error: "conflict",
      message:
        "Someone else saved changes while you were editing. Reload to see the latest version.",
    };
  }

  const row = await readMedicalDocumentRow(db, docId);
  if (!row) {
    return {
      ok: false,
      error: "unknown",
      message: "Updated the document but couldn't read it back.",
    };
  }
  return { ok: true, document: row };
}

export type DeleteMedicalDocumentResult =
  | { ok: true }
  | {
      ok: false;
      error: "forbidden" | "not_found" | "mfa_verify" | "unknown";
      message: string;
      redirectTo?: string;
    };

export async function deleteMedicalDocument(
  treeId: string,
  docId: string
): Promise<DeleteMedicalDocumentResult> {
  const db = (await createSupabaseServerClient()) as unknown as SupabaseClient;

  const mfa = await requireMedicalStepUp(db, treeId);
  if (!mfa.ok) {
    return {
      ok: false,
      error: "mfa_verify",
      message: mfa.message,
      redirectTo: mfa.redirectTo,
    };
  }

  // Read the path before the row is gone — it is the only record of which
  // blob belongs to this document.
  const { data: existing } = await db
    .from("medical_documents")
    .select("storage_path")
    .eq("id", docId)
    .eq("tree_id", treeId)
    .maybeSingle();
  const storagePath =
    (existing as { storage_path?: string } | null)?.storage_path ?? null;

  const { error, count } = await db
    .from("medical_documents")
    .delete({ count: "exact" })
    .eq("id", docId)
    .eq("tree_id", treeId);

  if (error) {
    if (error.code === "42501") {
      return {
        ok: false,
        error: "forbidden",
        message: "You don't have permission to delete this document.",
      };
    }
    return { ok: false, error: "unknown", message: error.message };
  }
  if ((count ?? 0) === 0) {
    const { data: stillThere } = await db
      .from("medical_documents")
      .select("id")
      .eq("id", docId)
      .eq("tree_id", treeId)
      .maybeSingle();
    if (stillThere) {
      return {
        ok: false,
        error: "forbidden",
        message: "You don't have permission to delete this document.",
      };
    }
    return {
      ok: false,
      error: "not_found",
      message: "That document no longer exists. Reload to see the latest.",
    };
  }

  // Row first, bytes second — same order as deletePersonPhoto. A failed
  // remove leaves an unreadable orphan; the reverse would leave a listed
  // document that 404s when opened.
  if (storagePath) {
    const { error: removeErr } = await db.storage
      .from(MEDICAL_DOC_BUCKET)
      .remove([storagePath]);
    if (removeErr) {
      logger.error(
        { err: removeErr, treeId, docId },
        "deleteMedicalDocument storage remove failed"
      );
    }
  }

  return { ok: true };
}
