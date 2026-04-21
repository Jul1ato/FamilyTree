import { readFileSync } from "node:fs";
import { buildDomain, ParseResult } from "./domain.js";
import { decodeHzb, splitTables } from "./tables.js";

export * from "./domain.js";
export * from "./canonical.js";
export { splitTables, decodeHzb } from "./tables.js";
export { parseHazaDate } from "./dates.js";
export { parseCsvRow } from "./csv.js";

export function parseHzbBuffer(buffer: Buffer): ParseResult {
  const text = decodeHzb(buffer);
  const tables = splitTables(text);
  return buildDomain(tables);
}

export function parseHzbFile(path: string): ParseResult {
  return parseHzbBuffer(readFileSync(path));
}
