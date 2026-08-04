/**
 * Escape a user-typed string so PostgREST's `like`/`ilike` filters match it
 * literally instead of treating it as a pattern.
 *
 * Four characters matter, and the third is easy to miss:
 *
 *   `%`  `_`   LIKE wildcards. Unescaped, a place typed as "Amsterdam_Noord"
 *              also matches "AmsterdamXNoord".
 *   `*`         PostgREST's own wildcard — it rewrites `*` to `%` in
 *              like/ilike patterns before Postgres ever sees them, so
 *              escaping only the SQL metacharacters still leaves a hole.
 *   `\`         the LIKE escape character itself. Unescaped it either eats
 *              the next character or, when the string ends with one, makes
 *              Postgres reject the whole query with 22025 "LIKE pattern must
 *              not end with escape character". Two real rows in this database
 *              ("Schiedam\", "Den Haag \") did exactly that.
 *
 * One caveat, deliberate: a literal `*` cannot be expressed through PostgREST
 * at all. Its rewrite is not escape-aware — we send `\*`, it becomes `\%`, and
 * Postgres reads that as a literal `%`. So for a name containing `*` the
 * escaped pattern both **misses the row it meant** and **may match an
 * unrelated row** whose name has a `%` in the same position. It is still worth
 * escaping: the star can then never act as a wildcard. But an ilike result is
 * a *candidate set*, never an answer — callers confirm the match in JS, and
 * skip the ilike entirely for names containing `*`, where it cannot help. See
 * findPlaceIdByName in lib/db/place-resolver.ts.
 *
 * Escaping is NOT idempotent — each pass adds a layer, and a twice-escaped
 * string matches the escape characters literally. Apply it exactly once, at
 * the call site that builds the pattern.
 */
export function escapeLike(s: string): string {
  return s.replace(/[\\%_*]/g, "\\$&");
}
