"use server";

import { createSupabaseServerClient } from "@/lib/supabase/server";
import { PersonEditsSchema, CreatePersonSchema } from "@/lib/validation/schemas";
import logger from "@/lib/logger";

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

  // The RLS write policy requires the caller to be owner/editor. An
  // unauthorized user's update silently affects 0 rows — we distinguish
  // that from a genuine conflict by re-fetching after.
  const { data: updated, error } = await db
    .from("persons")
    .update({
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
    })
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

  // No revalidatePath: the client patches local state optimistically via
  // onPatchPerson after this returns. Forcing a server re-render here
  // would trigger a full get_tree_payload refetch and snap the UI back.
  return { ok: true, updatedAt: updated.updated_at as string };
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

  // No revalidatePath: the delete button handler on the client navigates
  // to /t/{treeId}/tree and calls router.refresh(), which re-fetches
  // the next page fresh. The trash page also calls router.refresh() on
  // its own restore flow.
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

  // No revalidatePath: TrashList.tsx calls router.refresh() after this
  // returns, which re-fetches the trash page fresh.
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
    // Parent-child cycle check: if p2 (the proposed parent) is already
    // a descendant of p1 (the child), this edge would create a cycle.
    const cycle = await wouldCreateCycle(db, treeId, /* child */ p1, /* parent */ p2);
    if (cycle) {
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

  // No revalidatePath: the drawer patches relations optimistically via
  // onPatchRelations after this returns.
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

  // No revalidatePath: the drawer patches relations optimistically via
  // onPatchRelations after this returns.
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

  // No revalidatePath: the drawer calls router.refresh() after this
  // because the brand-new person isn't in the client payload yet.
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

  // No revalidatePath: the drawer's avatar handler patches the person
  // locally via onPatchPerson with the new avatarPath.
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

  // No revalidatePath: the drawer's avatar delete handler patches the
  // person locally via onPatchPerson with avatarPath: null.
  return { ok: true };
}

// Walks descendants of `child`. Returns true if `parent` is reachable —
// meaning adding parent_child(child → parent) would close a cycle.
async function wouldCreateCycle(
  db: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  treeId: string,
  childId: string,
  parentId: string
): Promise<boolean> {
  // Pull all parent_child edges for this tree in one shot. On our demo
  // that's ~17k rows and <1 MB, well within PostgREST's 1000-row pages
  // for a paged scan — but we can simplify by hitting the DB once with
  // pagination.
  const pageSize = 1000;
  const downstream = new Map<string, string[]>(); // parent → children
  let from = 0;
  while (true) {
    const { data, error } = await db
      .from("relations")
      .select("person1_id, person2_id")
      .eq("tree_id", treeId)
      .eq("kind", "parent_child")
      .range(from, from + pageSize - 1);
    if (error) throw error;
    if (!data || data.length === 0) break;
    for (const r of data) {
      const child = r.person1_id as string;
      const parent = r.person2_id as string;
      const list = downstream.get(parent);
      if (list) list.push(child);
      else downstream.set(parent, [child]);
    }
    if (data.length < pageSize) break;
    from += pageSize;
  }

  // BFS from `child` downwards; if we hit `parent`, it's a cycle.
  const visited = new Set<string>([childId]);
  const stack = [childId];
  while (stack.length) {
    const cur = stack.pop()!;
    if (cur === parentId) return true;
    for (const kid of downstream.get(cur) ?? []) {
      if (visited.has(kid)) continue;
      visited.add(kid);
      stack.push(kid);
    }
  }
  return false;
}
