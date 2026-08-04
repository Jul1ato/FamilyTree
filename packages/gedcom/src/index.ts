export * from "./types.js";
export { looksLikeGedcom } from "./sniff.js";
export { decodeGedcom, decodeAnsel, readDeclaredCharset, type Charset } from "./encoding.js";
export {
  tokenize,
  parseLine,
  nodeToText,
  MAX_LINE_LENGTH,
  MAX_LINES,
  MAX_DEPTH,
  MAX_RECORDS,
  MAX_VALUE_LENGTH,
  type GedcomLine,
  type GedcomNode,
  type TokenizeResult,
} from "./tokenizer.js";
export { parseGedcomDate, emitGedcomDate, isValidGedcomDateSyntax } from "./dates.js";
export { buildDomain, parseName } from "./domain.js";
export { buildFamilies, type BuiltFamily } from "./fam-builder.js";
export { serializeGedcom, type SerializeOptions } from "./serializer.js";

import { buildDomain } from "./domain.js";
import type { GedcomDomain } from "./types.js";

/** Parse a .ged upload end to end: bytes → decoded text → domain. */
export function parseGedcomBuffer(buffer: Uint8Array): GedcomDomain {
  return buildDomain(buffer);
}
