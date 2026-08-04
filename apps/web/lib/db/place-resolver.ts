import type { SupabaseClient } from "@supabase/supabase-js";
import { escapeLike } from "@/lib/db/escape-like";
import logger from "@/lib/logger";

// Turning a typed place name into a `places` row. Lives here rather than
// beside its callers so it can be tested directly: two of the columns it
// feeds have no text fallback, which makes a wrong answer here a deletion
// of recorded genealogy rather than a cosmetic miss.

// How many case-variant candidates to pull before giving up. Names are
// unique per tree (places_tree_name_uniq, 0052), so the only way to get
// more than a couple of hits is a pile of differently-cased spellings of
// one town — which we keep as distinct rows on purpose, but never make
// dozens of.
const PLACE_CANDIDATE_LIMIT = 20;

/**
 * The one place a typed place name is turned into the form we store and
 * search by: trimmed, and composed (NFC).
 *
 * Normalising the *needle* alone was not enough. The insert wrote the raw
 * string, so pasting a decomposed "Zweibrücken" from a Mac created a
 * decomposed row — and the byte-exact unique index is perfectly happy to
 * hold that alongside the composed one. Two rows, identical on screen,
 * which is the ambiguity 0052 exists to remove, and which no byte-exact
 * dedup will ever merge.
 *
 * This is not a rewrite of what someone typed. NFC and NFD are canonically
 * equivalent — Unicode's own position is that they are the same text — and
 * every one of this database's existing names is already NFC, so this only
 * keeps new rows consistent with the old ones.
 */
export function normalizePlaceName(text: string): string {
  return text.trim().normalize("NFC");
}

// "No place of that name" and "the lookup itself failed" must never be
// conflated. `persons.birth_place_id` and `relations.marriage_place_id`
// have no companion text column, so a caller that treats a failed lookup
// as "no place" writes null and the recorded birthplace is gone. The
// result carries which of the two happened.
export type PlaceLookup =
  | { ok: true; id: string | null }
  | { ok: false; message: string; code?: string };

// `code` is the Postgres SQLSTATE, carried so a caller can tell an RLS
// denial (42501 — "you may not edit this tree") apart from a database
// fault. Without it every refusal would surface as a server error, and
// the raw policy text would end up in front of the user.
export type PlaceResolution =
  | { ok: true; placeId: string | null }
  | { ok: false; message: string; code?: string };

/**
 * Find an existing place by name, scoped to the tree. Up to three steps,
 * because no single query is both exact and forgiving:
 *
 *  1. `eq` on the name. No pattern matching is involved, so nothing in the
 *     string can be misread — this is the path that handles the names
 *     carrying `%`, `_`, `*` or `\`. After 0052 it is a unique-index probe.
 *  2. If that misses, an escaped `ilike` to catch a different casing
 *     ("amsterdam" typed against a stored "Amsterdam"). The rows it returns
 *     are candidates, not answers — we confirm each in JS — because
 *     escapeLike cannot express a literal `*`: PostgREST rewrites `*` to
 *     `%` without honouring the backslash, so `\*` ends up meaning "a
 *     literal percent". A name containing `*` therefore skips this step
 *     entirely; the query could only ever match the wrong row.
 *  3. If that misses too, run BOTH of those again on the NFC-normalised
 *     name. Composed and decomposed spellings of "Zweibrücken" are
 *     different bytes, so they miss both queries above and the unique
 *     index treats them as different places — but they read identically to
 *     a person, and a paste from macOS is a routine way to get one.
 *     Repeating both steps, not just the exact one, is what makes a name
 *     that is decomposed *and* differently cased resolve.
 *
 * The reverse direction — a decomposed name already stored, searched for
 * with a composed one — still misses. Every one of this database's names
 * is NFC, and every insert goes through the same trim, so it is not
 * currently reachable; closing it properly would mean normalising on the
 * database side.
 *
 * Ordering is (created_at, id) rather than created_at alone: bulk-imported
 * rows share a single timestamp, so created_at on its own picks a winner at
 * the database's discretion and a repeated save or a revert can land on a
 * different row each time.
 */
export async function findPlaceIdByName(
  db: SupabaseClient,
  treeId: string,
  trimmed: string
): Promise<PlaceLookup> {
  const exactMatch = async (name: string): Promise<PlaceLookup> => {
    const { data, error } = await db
      .from("places")
      .select("id")
      .eq("tree_id", treeId)
      .eq("name", name)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (error) return { ok: false, message: error.message, code: error.code };
    return { ok: true, id: (data as { id: string } | null)?.id ?? null };
  };

  // Exact-then-case-insensitive, as one unit. Both halves have to run
  // against the *same* spelling: normalising only for the exact probe
  // would leave a decomposed name that also differs in case falling
  // through both halves, which is how "aerschot-belgië" typed with a
  // combining diaeresis missed the stored "Aerschot-België".
  const lookup = async (name: string): Promise<PlaceLookup> => {
    const exact = await exactMatch(name);
    if (!exact.ok || exact.id) return exact;

    // PostgREST rewrites `*` to `%` without honouring the escape, so for
    // a name containing one the pattern can only ever match some other
    // row. Nothing is lost by not asking.
    if (name.includes("*")) return { ok: true, id: null };

    const { data: candidates, error } = await db
      .from("places")
      .select("id, name")
      .eq("tree_id", treeId)
      .ilike("name", escapeLike(name))
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .limit(PLACE_CANDIDATE_LIMIT);
    if (error) return { ok: false, message: error.message, code: error.code };

    const needle = name.toLowerCase();
    const hit = ((candidates ?? []) as Array<{ id: string; name: string | null }>).find(
      (row) => (row.name ?? "").toLowerCase() === needle
    );
    return { ok: true, id: hit ? hit.id : null };
  };

  const found = await lookup(trimmed);
  if (!found.ok || found.id) return found;

  const normalized = trimmed.normalize("NFC");
  if (normalized !== trimmed) return lookup(normalized);

  return { ok: true, id: null };
}

/**
 * Resolve the form's freetext place into either a real FK or text
 * fallback. Case-insensitive name match scoped to the tree. Where several
 * rows differ only in casing we take the oldest — the data model doesn't
 * rank them, and matching consistently is more useful than throwing.
 *
 * Life events keep a `place_text` column, so a lookup that fails outright
 * falls back to the typed name like any unmatched place: the event still
 * says where it happened, it just isn't linked to a row.
 */
export async function resolvePlace(
  db: SupabaseClient,
  treeId: string,
  text: string
): Promise<{ place_id: string | null; place_text: string }> {
  const trimmed = normalizePlaceName(text);
  if (!trimmed) return { place_id: null, place_text: "" };
  const found = await findPlaceIdByName(db, treeId, trimmed);
  if (!found.ok) {
    logger.error({ err: found.message, treeId, name: trimmed }, "resolvePlace lookup failed");
  }
  return found.ok && found.id
    ? { place_id: found.id, place_text: "" }
    : { place_id: null, place_text: trimmed };
}

/**
 * Match an existing place by name, or insert a new tree-scoped place when
 * the user types something new. Empty input clears the FK.
 *
 * Never reports a place as absent because something went wrong: callers
 * that have no text column to fall back on would write null and erase what
 * the person had recorded.
 */
export async function resolveOrCreatePlace(
  db: SupabaseClient,
  treeId: string,
  text: string
): Promise<PlaceResolution> {
  const trimmed = normalizePlaceName(text);
  if (!trimmed) return { ok: true, placeId: null };

  const existing = await findPlaceIdByName(db, treeId, trimmed);
  if (!existing.ok) {
    logger.error(
      { err: existing.message, treeId, name: trimmed },
      "resolveOrCreatePlace lookup failed"
    );
    return { ok: false, message: existing.message, code: existing.code };
  }
  if (existing.id) return { ok: true, placeId: existing.id };

  const { data: created, error } = await db
    .from("places")
    .insert({ tree_id: treeId, name: trimmed })
    .select("id")
    .single();
  if (!error && created) return { ok: true, placeId: (created as { id: string }).id };

  // 23505 = unique_violation on places_tree_name_uniq (0052): another
  // request created this exact name between our lookup and our insert.
  // That is a race we lost, not a failure — the row we wanted provably
  // exists now, so read it back. If even that read fails we report the
  // failure rather than a null, because "absent" is the one answer we know
  // to be wrong.
  if ((error as { code?: string } | null)?.code === "23505") {
    const winner = await findPlaceIdByName(db, treeId, trimmed);
    if (winner.ok && winner.id) return { ok: true, placeId: winner.id };
  }

  logger.error({ err: error, treeId, name: trimmed }, "resolveOrCreatePlace insert failed");
  return {
    ok: false,
    message: error?.message ?? "The place could not be saved.",
    code: (error as { code?: string } | null)?.code,
  };
}
