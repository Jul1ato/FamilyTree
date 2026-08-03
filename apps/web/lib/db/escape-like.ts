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
 * at all. We send `\*`, PostgREST rewrites it to `\%`, and Postgres reads that
 * as a literal `%`. So a name containing `*` is neutralised — it can never act
 * as a wildcard — but it may match the wrong literal. Callers therefore treat
 * an ilike result as a *candidate set* and confirm the match in JS; see
 * findPlaceIdByName in the person actions.
 */
export function escapeLike(s: string): string {
  return s.replace(/[\\%_*]/g, "\\$&");
}
