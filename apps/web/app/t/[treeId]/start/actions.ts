"use server";

import { revalidateTag } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { CreatePersonSchema, WizardPersonSchema, type WizardPersonInput } from "@/lib/validation/schemas";
import { insertStandalonePerson } from "@/lib/db/standalone-person";
import { resolveOrCreatePlace, type PlaceResolution } from "@/lib/db/place-resolver";
import { addRelation } from "@/app/t/[treeId]/tree/[personId]/actions";
import logger from "@/lib/logger";

export type CreateFirstPersonResult =
  | { ok: true; personId: string }
  | { ok: false; message: string };

/** The degenerate case of the wizard: one person, no relations. Used by
 *  the plain add-first-person form and kept as a fallback entry point
 *  even once the wizard ships. */
export async function createFirstPerson(
  treeId: string,
  input: { firstName: string; surname: string; gender: "M" | "V" | "X" }
): Promise<CreateFirstPersonResult> {
  const firstName = input.firstName.trim();
  const surname = input.surname.trim();
  const name = [firstName, surname].filter(Boolean).join(" ");
  const parsed = CreatePersonSchema.safeParse({ name, gender: input.gender });
  if (!parsed.success) {
    return { ok: false, message: parsed.error.issues[0].message };
  }

  const db = await createSupabaseServerClient();
  const result = await insertStandalonePerson(
    db,
    treeId,
    { name, gender: input.gender },
    { firstName, surname }
  );
  if (!result.ok) {
    return { ok: false, message: result.message };
  }

  revalidateTag(`dashboard:${treeId}`);
  return { ok: true, personId: result.person.id };
}

/** Shared by createHomePerson and addWizardParent: validate, force
 *  alive=false on a recorded death date (mirrors updatePerson), and
 *  resolve the birthplace before any row is written. */
async function prepareWizardPerson(
  db: SupabaseClient,
  treeId: string,
  input: WizardPersonInput
): Promise<
  | { ok: true; name: string; extras: Parameters<typeof insertStandalonePerson>[3] }
  | { ok: false; message: string }
> {
  const parsed = WizardPersonSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, message: parsed.error.issues[0].message };
  }
  const d = parsed.data;
  const deathDateRaw = d.deathDateRaw.trim();
  const alive = deathDateRaw ? false : d.alive;

  const birthPlace = d.birthPlace.trim()
    ? await resolveOrCreatePlace(db, treeId, d.birthPlace)
    : ({ ok: true, placeId: null } as PlaceResolution);
  if (!birthPlace.ok) {
    return { ok: false, message: birthPlace.message };
  }

  return {
    ok: true,
    name: [d.firstName, d.surname].filter(Boolean).join(" "),
    extras: {
      firstName: d.firstName,
      surname: d.surname,
      birthDateRaw: d.birthDateRaw.trim(),
      deathDateRaw,
      alive,
      birthPlaceId: birthPlace.placeId,
    },
  };
}

export type CreateHomePersonResult =
  | { ok: true; personId: string }
  | { ok: false; message: string };

/** The wizard's root step. Creates the person and sets them as the
 *  tree's permanent home — every default-focus lookup opens here from
 *  now on (migration 0065). */
export async function createHomePerson(
  treeId: string,
  input: WizardPersonInput
): Promise<CreateHomePersonResult> {
  const db = await createSupabaseServerClient();
  const prepared = await prepareWizardPerson(db, treeId, input);
  if (!prepared.ok) return prepared;

  const created = await insertStandalonePerson(
    db,
    treeId,
    { name: prepared.name, gender: input.gender },
    prepared.extras
  );
  if (!created.ok) return { ok: false, message: created.message };

  // Owner-only (trees_update RLS): an editor's update affects 0 rows,
  // not an error. That's fine — get_default_focus_person falls back to
  // the child-count heuristic, and the person they just created still
  // exists. Only a genuine query error is worth a log line.
  const { data: homeUpdated, error: homeErr } = await db
    .from("trees")
    .update({ home_person_id: created.person.id })
    .eq("id", treeId)
    .select("id")
    .maybeSingle();
  if (homeErr) {
    logger.error({ err: homeErr, treeId }, "createHomePerson: could not set home_person_id");
  } else if (!homeUpdated) {
    logger.info(
      { treeId, personId: created.person.id },
      "createHomePerson: home_person_id not set (caller is not the tree owner)"
    );
  }

  revalidateTag(`dashboard:${treeId}`);
  return { ok: true, personId: created.person.id };
}

export type AddWizardParentResult =
  | { ok: true; personId: string; partnerLinked: boolean }
  | { ok: false; message: string };

/** Used for both the parents step and the grandparents step: create a
 *  person and link them as a parent of `childId`. When this is the
 *  child's second recorded parent, best-effort links the two parents as
 *  partners too. */
export async function addWizardParent(
  treeId: string,
  childId: string,
  input: WizardPersonInput
): Promise<AddWizardParentResult> {
  const db = await createSupabaseServerClient();
  const prepared = await prepareWizardPerson(db, treeId, input);
  if (!prepared.ok) return prepared;

  const { count: existingParents, error: countErr } = await db
    .from("relations")
    .select("*", { count: "exact", head: true })
    .eq("tree_id", treeId)
    .eq("kind", "parent_child")
    .eq("person1_id", childId);
  if (countErr) {
    return { ok: false, message: countErr.message };
  }
  if ((existingParents ?? 0) >= 2) {
    return { ok: false, message: "This person already has two parents recorded." };
  }

  const created = await insertStandalonePerson(
    db,
    treeId,
    { name: prepared.name, gender: input.gender },
    prepared.extras
  );
  if (!created.ok) return { ok: false, message: created.message };

  // Child is always person1 — parent_child stores (child, parent).
  const link = await addRelation(treeId, childId, created.person.id, "parent_child");
  if (!link.ok) {
    // Best-effort rollback of the orphan person, same as
    // createPersonAndLink — if this also fails, the user sees the error
    // and can clean up the floating person from the tree afterwards.
    await db.from("persons").delete().eq("id", created.person.id).eq("tree_id", treeId);
    return { ok: false, message: link.message };
  }

  let partnerLinked = false;
  if ((existingParents ?? 0) === 1) {
    const { data: parentRows } = await db
      .from("relations")
      .select("person2_id")
      .eq("tree_id", treeId)
      .eq("kind", "parent_child")
      .eq("person1_id", childId);
    const otherParentId = ((parentRows ?? []) as Array<{ person2_id: string }>)
      .map((r) => r.person2_id)
      .find((id) => id !== created.person.id);
    if (otherParentId) {
      const partner = await addRelation(treeId, otherParentId, created.person.id, "partner");
      partnerLinked = partner.ok;
    }
  }

  revalidateTag(`dashboard:${treeId}`);
  return { ok: true, personId: created.person.id, partnerLinked };
}
