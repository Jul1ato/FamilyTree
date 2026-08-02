import { readFileSync } from "node:fs";
import { buildDomain, ParseResult } from "./domain.js";
import { decodeHzb, extractMemoSection, splitTables } from "./tables.js";

export * from "./domain.js";
export * from "./canonical.js";
export {
  splitTables,
  decodeHzb,
  extractMemoSection,
  resolveMemo,
  looksLikeHzb,
} from "./tables.js";
export { parseHazaDate } from "./dates.js";
export type { HazaDate } from "./dates.js";
export { parseCsvRow } from "./csv.js";

export function parseHzbBuffer(buffer: Buffer): ParseResult {
  const text = decodeHzb(buffer);
  const tables = splitTables(text);
  return buildDomain(tables, extractMemoSection(buffer));
}

export function parseHzbFile(path: string): ParseResult {
  return parseHzbBuffer(readFileSync(path));
}
