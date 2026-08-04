export * from "./types.js";
export { looksLikeGedcom } from "./sniff.js";
export { decodeGedcom, decodeAnsel, readDeclaredCharset } from "./encoding.js";
export { tokenize, parseLine, nodeToText, MAX_LINE_LENGTH, MAX_LINES, MAX_DEPTH, MAX_RECORDS, MAX_VALUE_LENGTH, } from "./tokenizer.js";
export { parseGedcomDate, emitGedcomDate, isValidGedcomDateSyntax } from "./dates.js";
export { buildDomain, parseName } from "./domain.js";
export { buildFamilies } from "./fam-builder.js";
export { serializeGedcom } from "./serializer.js";
import { buildDomain } from "./domain.js";
/** Parse a .ged upload end to end: bytes → decoded text → domain. */
export function parseGedcomBuffer(buffer) {
    return buildDomain(buffer);
}
