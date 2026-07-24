export interface HzbTable {
    name: string;
    declaredRowCount: number;
    columns: string[];
    rows: string[][];
}
export declare function decodeHzb(buffer: Buffer): string;
export declare function extractMemoSection(buffer: Buffer): string;
export declare function resolveMemo(memoSection: string, pointer: string): string;
export declare function splitTables(text: string): HzbTable[];
export declare function indexColumns(cols: string[]): Record<string, number>;
export declare function cell(row: string[], idx: number | undefined): string;
