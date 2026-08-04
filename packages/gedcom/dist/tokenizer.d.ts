import type { GedcomWarning } from "./types.js";
/** Real exporters break the spec's 255 far past any sane margin; this is
 *  the memory guard, not a conformance check. */
export declare const MAX_LINE_LENGTH = 32768;
export declare const MAX_LINES = 3000000;
export declare const MAX_DEPTH = 32;
export declare const MAX_RECORDS = 500000;
/** After CONC/CONT reassembly — a 1MB NOTE is already absurd. */
export declare const MAX_VALUE_LENGTH = 1000000;
export interface GedcomLine {
    level: number;
    xref: string | null;
    tag: string;
    value: string;
    /** 1-based line number in the decoded text. */
    line: number;
}
export interface GedcomNode {
    tag: string;
    xref: string | null;
    value: string;
    children: GedcomNode[];
    line: number;
}
export interface TokenizeResult {
    records: GedcomNode[];
    warnings: GedcomWarning[];
    /** True when the file ended without `0 TRLR`. */
    truncated: boolean;
    totalLines: number;
}
/** Parse one physical line. Returns null when it is not a GEDCOM line. */
export declare function parseLine(raw: string, lineNo: number): GedcomLine | null;
export declare function tokenize(text: string): TokenizeResult;
/**
 * Render a node back to GEDCOM text with its level rebased to `base`.
 * This is what gets archived in `import_records.raw`, so it must be a
 * faithful round-trip of everything we chose not to map — long values are
 * re-split into CONC/CONT by the serializer at export time.
 */
export declare function nodeToText(node: GedcomNode, base?: number): string;
