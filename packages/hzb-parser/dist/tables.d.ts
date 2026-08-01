export interface HzbTable {
    name: string;
    declaredRowCount: number;
    columns: string[];
    rows: string[][];
}
/**
 * Cheap structural check that a buffer really is an .hzb backup, so
 * upload paths can reject junk before handing megabytes to the parser.
 *
 * An .hzb starts with the 16-byte binary prefix (bytes 4-8 and 8-12 are
 * the little-endian text/memo section lengths) immediately followed by
 * the first CSV table header — e.g. `BEROEP,0000001215,"10-04-2026 ..."`.
 * Requiring that header at offset 16, plus self-consistent section
 * lengths, is enough to rule out anything that isn't this format.
 */
export declare function looksLikeHzb(buffer: Buffer): boolean;
export declare function decodeHzb(buffer: Buffer): string;
export declare function extractMemoSection(buffer: Buffer): string;
export declare function resolveMemo(memoSection: string, pointer: string): string;
export declare function splitTables(text: string): HzbTable[];
export declare function indexColumns(cols: string[]): Record<string, number>;
export declare function cell(row: string[], idx: number | undefined): string;
