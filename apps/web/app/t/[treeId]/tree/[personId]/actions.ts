"use server";

import { revalidateTag } from "next/cache";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { PersonEditsSchema, CreatePersonSchema } from "@/lib/validation/schemas";
import logger from "@/lib/logger";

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
  alive: boolean | null;
  notes: string;
  isPlaceholder: boolean;
  // Present only when the caller has admin/owner role and the form
  // rendered the privacy toggle. Server-side we verify permission
  // again before including it in the UPDATE — editor forms never even
  // set this field, so it's optional on the wire.
  hidden?: boolean;
}

export type UpdatePersonResult =
  | { ok: true; updatedAt: string }
  | { ok: false; error: "conflict" | "validation" | "forbidden" | "unknown"; message: string };

export async function updatePerson(
  treeId: string,
  personId: string,
  expectedUpdatedAt: string,
  edits: PersonEdits
): Promise<UpdatePersonResult> {
  const parsed = PersonEditsSchema.safeParse(edits);
  if (!parsed.success) {
    return { ok: false, error: "validation", message: parsed.error.issues[0].message };
  }
  if (!edits.isPlaceholder && !edits.name.trim()) {
    return { ok: false, error: "validation", message: "Name is required for non-placeholder persons." };
  }

  const db = await createSupabaseServerClient();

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
    death_date_raw: edits.deathDateRaw.trim() || null,
    alive: edits.alive,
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
  const { data: updated, error } = await db
    .from("persons")
    .update(updatePayload)
    .eq("id", personId)
    .eq("tree_id", treeId)
    .eq("updated_at", expectedUpdatedAt)
    .select("id, updated_at")
    .maybeSingle();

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

  return { ok: true, updatedAt: updated.updated_at as string };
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
  | { ok: true }
  | { ok: false; error: "forbidden" | "not_found" | "unknown"; message: string };

export async function deletePerson(
  treeId: string,
  personId: string
): Promise<DeletePersonResult> {
  const db = await createSupabaseServerClient();

  // Snapshot first — the relations table cascades, so once we fire the
  // persons DELETE we lose the edges forever. Save them to the audit
  // table so a restore can reconstitute everything. RLS guarantees we
  // only read rows from trees the caller is a member of.
  const [{ data: personRow, error: pErr }, { data: relationRows, error: rErr }] =
    await Promise.all([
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
    ]);
  if (pErr) return { ok: false, error: "unknown", message: pErr.message };
  if (rErr) return { ok: false, error: "unknown", message: rErr.message };
  if (!personRow) {
    return {
      ok: false,
      error: "not_found",
      message: "Person no longer exists (or you can't see it).",
    };
  }

  const { error: auditErr } = await db.from("deletion_audit").insert({
    tree_id: treeId,
    original_person_id: personId,
    person_name: personRow.name ?? "",
    person_snapshot: personRow,
    relations_snapshot: relationRows ?? [],
  });
  if (auditErr) {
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

  const { error, count } = await db
    .from("persons")
    .delete({ count: "exact" })
    .eq("id", personId)
    .eq("tree_id", treeId);

  if (error) {
    if (error.code === "42501") {
      return {
        ok: false,
        error: "forbidden",
        message: "You don't have permission to delete from this tree.",
      };
    }
    return { ok: false, error: "unknown", message: error.message };
  }
  if ((count ?? 0) === 0) {
    // Person vanished between our snapshot and delete — race. Drop the
    // now-useless audit row to keep the trash clean.
    await db
      .from("deletion_audit")
      .delete()
      .eq("original_person_id", personId)
      .is("restored_at", null);
    return {
      ok: false,
      error: "not_found",
      message: "Person no longer exists (or you can't see it).",
    };
  }

  revalidateTag(`trash:${treeId}`);
  revalidateTag(`dashboard:${treeId}`);
  return { ok: true };
}

// Restore a previously-deleted person from the deletion_audit table.
// Re-creates the person with the same UUID so any bookmarks / URLs that
// referenced them continue to work. Re-inserts every relation whose
// OTHER endpoint still exists; skipped edges are reported so the user
// can rewire them manually.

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
  const snap = audit.person_snapshot as Record<string, unknown>;
  // `updated_at` will be touched by the set_updated_at trigger; that's
  // fine. We keep everything else exactly as snapshotted.
  const { error: insErr } = await db.from("persons").insert(snap);
  if (insErr) {
    if (insErr.code === "23505") {
      return {
        ok: false,
        error: "conflict",
        message: "A person with that id already exists. It may have been restored elsewhere.",
      };
    }
    if (insErr.code === "42501") {
      return {
        ok: false,
        error: "forbidden",
        message: "You don't have permission to restore in this tree.",
      };
    }
    return { ok: false, error: "unknown", message: insErr.message };
  }

  // 2) Re-insert relations. Skip any whose other endpoint no longer
  //    exists. Do one round-trip to check existence of all referenced
  //    persons, then bulk insert the survivable ones.
  const rels = (audit.relations_snapshot as Array<Record<string, unknown>>) ?? [];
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
      // Rare — we could leave the person re-created but without edges.
      // Return partial success so the UI can explain.
      await db
        .from("deletion_audit")
        .update({ restored_at: new Date().toISOString() })
        .eq("id", auditId);
      revalidateTag(`trash:${treeId}`);
      revalidateTag(`dashboard:${treeId}`);
      return {
        ok: true,
        personId: audit.original_person_id as string,
        skippedRelations: rels.length,
      };
    }
  }

  await db
    .from("deletion_audit")
    .update({ restored_at: new Date().toISOString() })
    .eq("id", auditId);

  revalidateTag(`trash:${treeId}`);
  revalidateTag(`dashboard:${treeId}`);
  return {
    ok: true,
    personId: audit.original_person_id as string,
    skippedRelations,
  };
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
  | { ok: true }
  | {
      ok: false;
      error: "self_loop" | "duplicate" | "cycle" | "forbidden" | "validation" | "unknown";
      message: string;
    };

export async function addRelation(
  treeId: string,
  person1Id: string,
  person2Id: string,
  kind: RelationKind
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

  const { error } = await db.from("relations").insert({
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
  return { ok: true };
}

export async function removeRelation(
  treeId: string,
  person1Id: string,
  person2Id: string,
  kind: RelationKind
): Promise<RelationMutationResult> {
  const db = await createSupabaseServerClient();

  // We don't know the exact stored direction for symmetric kinds, so
  // canonicalize the same way we insert.
  let p1 = person1Id;
  let p2 = person2Id;
  if (kind === "partner" || kind === "lives_with") {
    if (p1 > p2) [p1, p2] = [p2, p1];
  }

  const { error, count } = await db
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
  return { ok: true };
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

export type CreateAndLinkResult =
  | { ok: true; newPersonId: string }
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
  }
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

  // Split the name once. We don't try to be clever — users will typically
  // clean it up via the edit form — but splitting into first + surname is
  // the most useful default for the name_parts fields so the search still
  // finds the person by surname.
  const parts = name.split(/\s+/).filter(Boolean);
  const firstName = parts.length > 0 ? parts[0] : "";
  const surname = parts.length > 1 ? parts.slice(1).join(" ") : "";

  // Create the person.
  const { data: created, error: insertErr } = await db
    .from("persons")
    .insert({
      tree_id: treeId,
      name,
      first_name: firstName,
      surname,
      gender: newPerson.gender,
      is_placeholder: false,
    })
    .select("id")
    .single();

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
  if (role === "parent") {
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
  return { ok: true, newPersonId };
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
