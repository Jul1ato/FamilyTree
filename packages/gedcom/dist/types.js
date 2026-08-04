// Shared vocabulary for the GEDCOM package.
//
// Two rules shape everything in here:
//
//   1. Warnings are CODES, never prose. They are persisted into
//      import_jobs.stats and rendered in two locales, so the text lives in
//      the web app's translation table and only the code + params travel.
//   2. Params are redaction-safe by construction: tags, xrefs, line
//      numbers, counts, and short snippets — never the value of a
//      sensitive tag (SSN/IDNO/vendor `_*`). See REDACTED_TAGS.
/**
 * Tags whose *values* must never appear in a warning param or in the
 * persisted import report. The full text still reaches the byte-perfect
 * bucket archive and `import_records`, both service-role-only.
 */
export const REDACTED_TAGS = new Set(["SSN", "IDNO", "RFN", "AFN"]);
export function isRedactedTag(tag) {
    return REDACTED_TAGS.has(tag) || tag.startsWith("_");
}
export const EVENT_KINDS = new Set([
    "baptism",
    "burial",
    "cremation",
    "profession",
    "residence",
    "marriage_banns",
    "church_wedding",
    "divorce",
    "witness_baptism",
    "marriage_witness",
    "stillborn",
    "death_circumstance",
    "alias",
    "origin",
    "other",
]);
/** Key an edge by its endpoints so events can attach without ids. */
export function edgeKey(kind, p1, p2) {
    return `${p1}|${p2}|${kind}`;
}
