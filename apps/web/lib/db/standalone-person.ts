import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import logger from "@/lib/logger";
import { splitFullName } from "@/lib/names";
import type { CreatedPerson } from "@/app/t/[treeId]/tree/[personId]/actions";

// Shared by every caller that creates a person with no anchor to link
// to yet: the records feature's "witness on a certificate" case, and
// the /start route's "first person in an empty tree" and wizard cases.
// Same insert shape as createPersonAndLink minus the link, so the
// change_log trigger logs it identically and Trash can restore it.
//
// Pure DB layer — no validation, no revalidateTag. Callers own both:
// they know which schema applies and which cache tag their own writes
// already invalidate.

export type StandalonePersonExtras = {
  firstName?: string;
  surname?: string;
  birthDateRaw?: string;
  deathDateRaw?: string;
  alive?: boolean | null;
  birthPlaceId?: string | null;
};

export type InsertStandalonePersonResult =
  | { ok: true; person: CreatedPerson }
  | { ok: false; error: "forbidden" | "unknown"; message: string };

export async function insertStandalonePerson(
  db: SupabaseClient,
  treeId: string,
  newPerson: { name: string; gender: "M" | "V" | "X" },
  extras?: StandalonePersonExtras
): Promise<InsertStandalonePersonResult> {
  const name = newPerson.name.trim();

  // The same Dutch-aware split createPersonAndLink uses (lib/names),
  // so "van der Meer" lands with its tussenvoegsel in the right field
  // straight away. Callers that already know the parts (the /start
  // forms ask for first name and surname separately) pass them
  // through extras instead of round-tripping through the split.
  const split = splitFullName(name);
  const firstName = extras?.firstName?.trim() || split.firstName;
  // An explicit surname from the caller carries its own particle
  // convention ("van der Meer" stays whole), so middle_name stays
  // empty; otherwise both come from the split.
  const middleName = extras?.surname !== undefined ? "" : split.middleName;
  const surname = extras?.surname !== undefined ? extras.surname.trim() : split.surname;

  const insertPayload: Record<string, unknown> = {
    tree_id: treeId,
    name,
    first_name: firstName,
    middle_name: middleName,
    surname,
    gender: newPerson.gender,
    is_placeholder: false,
  };
  if (extras?.birthDateRaw !== undefined) {
    insertPayload.birth_date_raw = extras.birthDateRaw.trim() || null;
  }
  if (extras?.deathDateRaw !== undefined) {
    insertPayload.death_date_raw = extras.deathDateRaw.trim() || null;
  }
  if (extras?.alive !== undefined) {
    insertPayload.alive = extras.alive;
  }
  if (extras?.birthPlaceId !== undefined) {
    insertPayload.birth_place_id = extras.birthPlaceId;
  }

  const { data: created, error } = await db
    .from("persons")
    .insert(insertPayload)
    .select("id, name, first_name, surname, gender, updated_at")
    .single();

  if (error) {
    if (error.code === "42501") {
      return {
        ok: false,
        error: "forbidden",
        message: "You don't have permission to edit this tree.",
      };
    }
    logger.error({ err: error, treeId }, "insertStandalonePerson failed");
    return { ok: false, error: "unknown", message: error.message };
  }

  const row = created as unknown as {
    id: string;
    name: string | null;
    first_name: string | null;
    surname: string | null;
    gender: string | null;
    updated_at: string | null;
  };
  return {
    ok: true,
    person: {
      id: row.id,
      name: row.name ?? name,
      firstName: row.first_name ?? firstName,
      surname: row.surname ?? surname,
      gender: (row.gender as "M" | "V" | "X" | null) ?? newPerson.gender,
      updatedAt: row.updated_at ?? "",
    },
  };
}
