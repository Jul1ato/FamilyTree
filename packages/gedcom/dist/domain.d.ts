import { type GedcomDomain } from "./types.js";
import { type GedcomNode } from "./tokenizer.js";
interface NameParts {
    name: string;
    firstName: string;
    middleName: string;
    surname: string;
    nickname: string;
}
/**
 * GEDCOM gives a name two ways at once: the NAME value in
 * `Given /Surname/ Suffix` form, and optional GIVN/SURN/NICK/SPFX
 * substructures. The substructures win when present because they are
 * unambiguous; the slashed form is the fallback every old file uses.
 *
 * Dutch names make the prefix matter: "Jan van /Rozen/" and
 * "Jan /Rozen/" + "SPFX van" must both end up with surname "van Rozen",
 * or the same family sorts under two letters.
 */
export declare function parseName(node: GedcomNode): NameParts;
export declare function buildDomain(buffer: Uint8Array): GedcomDomain;
export {};
