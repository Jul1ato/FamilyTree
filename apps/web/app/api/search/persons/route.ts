import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureFreshSession } from "@/lib/supabase/ensure-session";
import { searchRateLimit } from "@/lib/ratelimit";
import { parseQuery, phoneticKey, searchParsed, YEAR_TOLERANCE } from "@/lib/search";
import type { SupabaseClient } from "@supabase/supabase-js";

// "Which of my trees is she in?"
//
// The search box on /trees, server side. One request covers every tree
// the caller is a member of, which until now took one page load and one
// search per tree — and only worked if you remembered to check them all.
//
// The work is split in two, and the split is the whole design:
//
//   * Postgres casts a wide net (search_persons_across_trees, migration
//     0060) and enforces the privacy rules — member trees only, hidden
//     people only for owners and admins.
//   * This route ranks the net's contents with searchParsed, the exact
//     scorer the in-tree search box runs in the browser.
//
// Ranking here rather than in SQL is what keeps the two boxes agreeing.
// A user who searches "Janszen" on the overview and then opens the tree
// and searches "Janszen" again must not be shown a different idea of who
// matched best, and the only reliable way to guarantee that is for one
// piece of code to decide it.

export const dynamic = "force-dynamic";

/**
 * How many rows the database may hand back before ranking.
 *
 * Deliberately much larger than the number of results shown: the SQL
 * predicate is a coarse net (substring OR trigram similarity) and the
 * scorer is the thing that knows what a good match is, so the scorer
 * needs to see enough rows to have an opinion. 400 rows of eight short
 * columns is well under a hundred kilobytes.
 */
const CANDIDATE_LIMIT = 400;

/** How many results the UI gets. A dropdown, not a report. */
const RESULT_LIMIT = 15;

interface Row {
  tree_id: string;
  tree_name: string;
  id: string;
  name: string;
  first_name: string | null;
  middle_name: string | null;
  surname: string | null;
  nickname: string | null;
  birth_date: string | null;
  death_date: string | null;
}

export async function GET(req: NextRequest) {
  const raw = (req.nextUrl.searchParams.get("q") ?? "").slice(0, 200);
  const parsed = parseQuery(raw, phoneticKey);
  // Answered without touching the database or the session: an empty
  // query has one correct answer and it is the same for everybody.
  if (parsed.empty) return NextResponse.json({ results: [], truncated: false });

  const db = (await createSupabaseServerClient()) as unknown as SupabaseClient;
  // Middleware skips session refresh for /api/search (see middleware.ts),
  // so freshness is ours; ensureFreshSession only goes to the network
  // when the token is genuinely near expiry.
  await ensureFreshSession(db);
  const {
    data: { session },
  } = await db.auth.getSession();
  // A 401 rather than a redirect. The caller is fetch() reading JSON, and
  // a bounce to /login arrives as a 200 page of HTML that it can only
  // report as "something went wrong".
  if (!session) {
    return NextResponse.json({ error: "not_signed_in" }, { status: 401 });
  }

  const { success } = await searchRateLimit.limit(session.user.id);
  if (!success) {
    return NextResponse.json(
      { error: "rate_limited" },
      { status: 429, headers: { "Retry-After": "60" } }
    );
  }

  // Particles go to the database along with everything else. They are
  // optional when scoring, but "van" is the only term in the query
  // "van der Meer" that the trigram index can do nothing useful with —
  // dropping them here would mean sending an empty term list for a query
  // that is nothing but particles.
  const terms = parsed.names.map((term) => term.text);

  // One range covering every year term, widened by the tolerance the
  // scorer will apply anyway. A superset is exactly right for a net: the
  // scorer re-checks each year term individually, including which of
  // birth and death a sigil pinned it to.
  const lo = parsed.years.length
    ? Math.min(...parsed.years.map((y) => y.from)) - YEAR_TOLERANCE
    : null;
  const hi = parsed.years.length
    ? Math.max(...parsed.years.map((y) => y.to)) + YEAR_TOLERANCE
    : null;

  const { data, error } = await db.rpc("search_persons_across_trees", {
    p_terms: terms,
    p_year_lo: lo,
    p_year_hi: hi,
    p_limit: CANDIDATE_LIMIT,
  });

  if (error) {
    console.warn("[search] rpc failed", error);
    return NextResponse.json({ error: "search_failed" }, { status: 500 });
  }

  const rows = (data ?? []) as Row[];
  const candidates = rows.map((row) => ({
    id: row.id,
    name: row.name,
    firstName: row.first_name ?? "",
    middleName: row.middle_name ?? "",
    surname: row.surname ?? "",
    nickname: row.nickname ?? "",
    birth: row.birth_date,
    death: row.death_date,
    treeId: row.tree_id,
    treeName: row.tree_name,
  }));

  const hits = searchParsed(candidates, parsed, { limit: RESULT_LIMIT });

  return NextResponse.json({
    results: hits.map((hit) => ({
      id: hit.person.id,
      name: hit.person.name,
      treeId: hit.person.treeId,
      treeName: hit.person.treeName,
      birth: hit.person.birth,
      death: hit.person.death,
      fuzzy: hit.fuzzy,
      matchedText: hit.matchedText,
    })),
    // The net was full, so somebody plausible may not have been in it.
    // Said out loud rather than left for the user to wonder about.
    truncated: rows.length >= CANDIDATE_LIMIT,
  });
}
