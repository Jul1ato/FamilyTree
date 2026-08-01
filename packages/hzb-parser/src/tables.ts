import { parseCsvRow } from "./csv.js";

// An .hzb backup is a 16-byte binary prefix (Matlab-v4-ish header, unused
// by us) followed by a concatenation of CSV tables. Each table begins with
// a header line matching:
//     NAME,NNNNNNNNNN,"DD-MM-YYYY HH:MM:SS",COL1,COL2,...
// NAME is uppercase letters + underscores, NNNN is a 10-digit zero-padded
// row count. Tables are separated by \r\n only — there is no explicit
// terminator, so we locate boundaries by scanning for the header pattern.

export interface HzbTable {
  name: string;
  declaredRowCount: number;
  columns: string[];
  rows: string[][];
}

const TABLE_HEADER = /^([A-Z][A-Z_]+),(\d{10}),"(\d{2}-\d{2}-\d{4} \d{2}:\d{2}:\d{2})",(.+)$/;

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
export function looksLikeHzb(buffer: Buffer): boolean {
  // 16-byte prefix + a plausible first header line.
  if (buffer.length < 64) return false;

  const textLen = buffer.readUInt32LE(4);
  const memoLen = buffer.readUInt32LE(8);
  if (textLen <= 0) return false;
  // Section lengths must fit the file (the trailer may be padded, so
  // allow slack in the other direction only).
  if (16 + textLen > buffer.length) return false;
  if (memoLen < 0 || 16 + textLen + memoLen > buffer.length + 4096) return false;

  // First table header must appear right after the prefix.
  const firstLine = buffer.subarray(16, 16 + 512).toString("latin1").split("\r\n")[0] ?? "";
  return TABLE_HEADER.test(firstLine);
}

export function decodeHzb(buffer: Buffer): string {
  // Skip the 16-byte Matlab-v4-ish binary prefix. After that, tables are
  // plain CP1252/Latin-1 text. Using "latin1" keeps every byte 1:1 so we
  // can later re-encode any field that turns out to be CP1252 without
  // having lost information.
  const body = buffer.subarray(16);
  return body.toString("latin1");
}

// The 16-byte prefix carries two little-endian uint32s: bytes 4-8 are the
// length of the CSV-tables section, bytes 8-12 the length of a trailing
// memo-blob section (16 + both lengths = file size). Long free-text fields
// (person/relation stories) are NOT stored inline — the XMEMO column holds
// an "offset:length" pointer into this memo section.
export function extractMemoSection(buffer: Buffer): string {
  if (buffer.length < 16) return "";
  const textLen = buffer.readUInt32LE(4);
  const memoLen = buffer.readUInt32LE(8);
  if (textLen <= 0 || memoLen <= 0) return "";
  if (16 + textLen + memoLen > buffer.length) return "";
  return buffer
    .subarray(16 + textLen, 16 + textLen + memoLen)
    .toString("latin1");
}

const MEMO_POINTER_RE = /^(\d+):(\d+)$/;

// Resolves an XMEMO "offset:length" pointer against the memo section.
// Returns "" for blank cells, malformed pointers, or out-of-range slices.
export function resolveMemo(memoSection: string, pointer: string): string {
  const m = MEMO_POINTER_RE.exec(pointer.trim());
  if (!m) return "";
  const offset = Number(m[1]);
  const length = Number(m[2]);
  if (offset + length > memoSection.length) return "";
  return memoSection
    .slice(offset, offset + length)
    .replace(/\r\n/g, "\n")
    .trim();
}

export function splitTables(text: string): HzbTable[] {
  const lines = text.split(/\r\n/);
  const tables: HzbTable[] = [];
  let i = 0;
  while (i < lines.length) {
    const m = TABLE_HEADER.exec(lines[i]);
    if (!m) {
      i++;
      continue;
    }
    const name = m[1];
    const declaredRowCount = Number(m[2]);
    // The header line is itself CSV: NAME, rowcount, timestamp, col1, col2...
    // We already matched the first three fields via the regex; parse the
    // rest as CSV to handle any quoted column names.
    const headerCsv = parseCsvRow(lines[i]);
    const columns = headerCsv.slice(3);
    i++;
    const rows: string[][] = [];
    // Consume rows until we see another table header or EOF. Because
    // relation memo fields etc. never contain a bare \r\n, line-oriented
    // parsing is safe.
    while (i < lines.length && !TABLE_HEADER.test(lines[i])) {
      if (lines[i].length === 0) {
        i++;
        continue;
      }
      rows.push(parseCsvRow(lines[i]));
      i++;
    }
    tables.push({ name, declaredRowCount, columns, rows });
  }
  return tables;
}

export function indexColumns(cols: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  cols.forEach((c, i) => (out[c] = i));
  return out;
}

export function cell(row: string[], idx: number | undefined): string {
  if (idx === undefined) return "";
  const v = row[idx];
  return v === undefined ? "" : v;
}
