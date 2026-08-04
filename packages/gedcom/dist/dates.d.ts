import type { GedcomDate, GedcomWarning } from "./types.js";
/**
 * Parse a DATE line value.
 *
 * `warnings` is appended to rather than returned so a caller can attribute
 * every warning to the line it came from.
 */
export declare function parseGedcomDate(raw: string, warnings?: GedcomWarning[], line?: number): GedcomDate;
/**
 * Turn a stored date back into GEDCOM syntax.
 *
 * Priority order, and each step is a deliberate fidelity choice:
 *   1. `raw` that is already valid GEDCOM → emitted verbatim. A file that
 *      came in through our importer leaves byte-identical.
 *   2. ISO / DD-MM-YYYY → the canonical `D MON YYYY` forms.
 *   3. A Haza packed integer → decoded, with ABT when the source flagged
 *      the date approximate. That precision bit exists nowhere else in the
 *      system: the SQL decoder discards it, so this is the one place the
 *      app ever surfaces "this date was a guess".
 *   4. Anything else → a date phrase `(…)`, which is legal 5.5.1 and
 *      lossless. Never dropped, never guessed at.
 */
export declare function emitGedcomDate(raw: string | null, decoded: string | null): string | null;
/**
 * Conservative syntax check for pass-through. Deliberately strict: a value
 * that only *might* be legal is better emitted as a phrase than as a date
 * another program will reject or, worse, misread.
 */
export declare function isValidGedcomDateSyntax(v: string): boolean;
