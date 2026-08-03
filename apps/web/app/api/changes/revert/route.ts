import { NextResponse, type NextRequest } from "next/server";
import { updatePerson } from "@/app/t/[treeId]/tree/[personId]/actions";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { serviceSupabase } from "@/lib/supabase/service";
import { changeRevertRateLimit, limitByIp } from "@/lib/ratelimit";
import { getClientIp } from "@/lib/request-ip";
import { rejectCrossSite, readJsonCapped } from "@/lib/api/csrf";
import {
  alreadyReverted,
  overruledByInvariants,
  revertConflicts,
  revertibleKeys,
  spliceRevert,
  type PersonRevertSource,
} from "@/lib/changes/revert";
import logger from "@/lib/logger";

// Undo one person edit from the change feed.
//
// A Route Handler for the same reason the person-update path is one
// (see app/api/persons/[personId]/update/route.ts:12-16): invoking the
// server action from the client soft-refreshes the RSC layout and takes
// the tree page down with it.
//
// The write itself goes through updatePerson — the same validation, the
// same can_manage_privacy gate, the same updated_at CAS, and the same
// 0047 trigger, so a revert appears in the feed as an ordinary edit
// attributed to whoever pressed the button. That attribution is the
// point: an undo is a change like any other.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const WRITE_ROLES = new Set(["owner", "admin", "editor"]);

interface ChangeLogRow {
  id: string;
  entity_type: string;
  action: string;
  person_id: string | null;
  changes: Record<string, unknown> | null;
  is_sensitive: boolean;
}

interface PersonRow extends PersonRevertSource {
  id: string;
  hidden: boolean | null;
  birth_place_id: string | null;
  death_place_id: string | null;
  updated_at: string;
}

function fail(error: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ ok: false, error, ...extra }, { status });
}

export async function POST(req: NextRequest) {
  const crossSite = rejectCrossSite(req);
  if (crossSite) return crossSite;

  const db = await createSupabaseServerClient();
  const {
    data: { session },
  } = await db.auth.getSession();
  const userId = session?.user.id ?? null;

  const { success: rlOk } = userId
    ? await changeRevertRateLimit.limit(userId)
    : await limitByIp(changeRevertRateLimit, getClientIp(req.headers));
  if (!rlOk) {
    return NextResponse.json(
      { ok: false, error: "rate_limited" },
      { status: 429, headers: { "Retry-After": "60" } }
    );
  }
  if (!userId) return fail("forbidden", 403);

  const parsed = await readJsonCapped<{ treeId?: string; changeId?: string }>(
    req,
    1024
  );
  if (!parsed.ok) return parsed.response;
  const treeId = parsed.data?.treeId ?? "";
  const changeId = parsed.data?.changeId ?? "";
  if (!UUID_RE.test(treeId) || !UUID_RE.test(changeId)) {
    return fail("validation", 400);
  }

  // Membership first, before the service-role read below touches
  // anything: change_log grants nothing to end users, so this query is
  // the only thing standing between a stranger's changeId guess and a
  // row of another tree's history.
  const { data: membership } = await db
    .from("memberships")
    .select("role")
    .eq("tree_id", treeId)
    .eq("user_id", userId)
    .maybeSingle();
  if (!membership || !WRITE_ROLES.has((membership as { role: string }).role)) {
    return fail("forbidden", 403);
  }

  let logRow: ChangeLogRow | null = null;
  try {
    const svc = serviceSupabase();
    const { data, error } = await svc
      .from("change_log")
      .select("id, entity_type, action, person_id, changes, is_sensitive")
      .eq("id", changeId)
      .eq("tree_id", treeId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    logRow = data as ChangeLogRow | null;
  } catch (err) {
    logger.error({ err, treeId, changeId }, "revert: change_log read failed");
    return fail("unknown", 500);
  }

  if (!logRow) return fail("not_found", 404);
  if (
    logRow.entity_type !== "person" ||
    logRow.action !== "update" ||
    logRow.is_sensitive ||
    !logRow.person_id
  ) {
    return fail("not_revertible", 400);
  }

  const fields = revertibleKeys(logRow.changes);
  if (fields.length === 0) return fail("not_revertible", 400);

  // Current state through the USER's client, not the service one: RLS
  // gets to re-decide whether this person is theirs to read, and the
  // updated_at it hands back is the CAS token for the write below.
  const { data: personData } = await db
    .from("persons")
    .select(
      "id, hidden, name, first_name, middle_name, surname, nickname, gender, " +
        "birth_date, birth_date_raw, death_date, death_date_raw, alive, notes, " +
        "is_placeholder, birth_place_id, death_place_id, updated_at"
    )
    .eq("id", logRow.person_id)
    .eq("tree_id", treeId)
    .maybeSingle();
  const person = personData as PersonRow | null;
  // Deleted (or invisible) — the diff describes someone who isn't there
  // to be edited any more. Restoring them is the Trash page's job.
  if (!person) return fail("person_gone", 409);

  // Defense in depth. updatePerson's own write is RLS-checked and the
  // 0017 trigger re-checks privacy on the row, but an editor should not
  // even learn that a revert against a hidden person would succeed.
  if (person.hidden) {
    const { data: canManage } = await (
      db as unknown as {
        rpc: (
          fn: string,
          args: Record<string, unknown>
        ) => Promise<{ data: unknown; error: unknown }>;
      }
    ).rpc("can_manage_privacy", { t: treeId });
    if (canManage !== true) return fail("forbidden", 403);
  }

  const placeIds = [person.birth_place_id, person.death_place_id].filter(
    (id): id is string => !!id
  );
  const placeNames = new Map<string, string>();
  if (placeIds.length > 0) {
    const { data: placeRows, error: placeErr } = await db
      .from("places")
      .select("id, name")
      .eq("tree_id", treeId)
      .in("id", placeIds);
    for (const p of (placeRows ?? []) as Array<{ id: string; name: string }>) {
      placeNames.set(p.id, p.name);
    }
    // This lookup feeds the PASSTHROUGH, not the diff — a place the
    // revert was never asked to touch. An unresolved name becomes an
    // empty string, which resolveOrCreatePlace turns into null, which
    // wipes a live place FK on a revert of some unrelated nickname. So
    // anything short of a complete answer has to stop the write.
    //
    // Places are reachable across trees (persons.birth_place_id has no
    // tree constraint — see 0047:148-152), so a missing row is not
    // hypothetical.
    if (placeErr || placeIds.some((id) => !placeNames.has(id))) {
      logger.error(
        { err: placeErr, treeId, personId: person.id },
        "revert: could not resolve the person's current places"
      );
      return fail("place_lookup_failed", 500);
    }
  }
  const places = {
    birthPlace: person.birth_place_id
      ? placeNames.get(person.birth_place_id) ?? null
      : null,
    deathPlace: person.death_place_id
      ? placeNames.get(person.death_place_id) ?? null
      : null,
  };

  // git refuses to revert a commit whose context has moved. So do we:
  // a field edited again since this change would be silently rolled back
  // to a value nobody asked for.
  const conflicts = revertConflicts(person, places, logRow.changes);
  if (conflicts.length > 0) {
    return fail("conflict", 409, { fields: conflicts });
  }

  // Every field already sits at its old value — undone earlier, or edited
  // back by hand. Writing anyway would touch updated_at, produce an empty
  // diff the 0047 trigger drops, and leave the reader with a "done" and
  // nothing to show for it.
  const already = alreadyReverted(person, places, logRow.changes);
  if (already.length >= fields.length) {
    return fail("already_reverted", 409, { fields: already });
  }

  const edits = spliceRevert(person, places, logRow.changes);

  // A death date always means deceased, so an "alive" revert against a
  // person who still has one would be swallowed by updatePerson and by
  // the 0036 trigger — and the empty diff would keep the 0047 trigger
  // from even recording the attempt. When that accounts for every field
  // in the change, refuse rather than report a revert that didn't happen.
  const overruled = overruledByInvariants(edits);
  if (overruled.length >= fields.length) {
    return fail("no_effect", 409, { fields: overruled });
  }

  // Wrapped for the same reason the update route wraps its own call: an
  // escaped throw here becomes Next's HTML 500, which the button can only
  // render as a generic failure.
  let result: Awaited<ReturnType<typeof updatePerson>>;
  try {
    result = await updatePerson(treeId, person.id, person.updated_at, edits);
  } catch (err) {
    logger.error({ err, treeId, changeId }, "revert: updatePerson threw");
    return fail("unknown", 500);
  }

  if (result.ok) {
    return NextResponse.json({
      ok: true,
      updatedAt: result.updatedAt,
      // Anything the write path overruled is named here rather than
      // folded into `reverted` — the feed row will show what actually
      // changed, and these are the fields it won't mention.
      reverted: fields.filter((f) => !overruled.includes(f)),
      ...(overruled.length > 0 ? { overruled } : {}),
    });
  }

  // Same mapping as the update route, including the CAS losing to a
  // concurrent save between our read above and this write.
  const status =
    result.error === "forbidden"
      ? 403
      : result.error === "conflict"
        ? 409
        : result.error === "validation"
          ? 400
          : 500;
  return NextResponse.json({ ok: false, error: result.error }, { status });
}
