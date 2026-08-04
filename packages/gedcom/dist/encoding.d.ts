import type { GedcomWarning } from "./types.js";
export type Charset = "utf-8" | "utf-16le" | "utf-16be" | "ansel" | "cp1252" | "ascii";
export interface DecodeResult {
    text: string;
    declared: string | null;
    detected: Charset;
    warnings: GedcomWarning[];
}
/**
 * Decode ANSEL. Combining marks are buffered and emitted AFTER the base
 * character, then NFC-normalized so "e" + U+0301 becomes a single "é" —
 * which is what every downstream comparison (dedupe, place matching,
 * round-trip equality) assumes.
 */
export declare function decodeAnsel(buf: Uint8Array, warnings: GedcomWarning[]): string;
/** Read `1 CHAR <value>` out of the header without decoding the whole file. */
export declare function readDeclaredCharset(buf: Uint8Array): string | null;
export declare function decodeGedcom(buffer: Uint8Array): DecodeResult;
