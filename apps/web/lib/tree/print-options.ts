import { buildIndexes } from "./indexes";
import type { TreePayload } from "./types";

export type PrintStyle = "classic" | "sepia" | "mono";
export type PrintFacts = "years" | "names" | "birth" | "death";
export type PrintChart = "ancestors" | "descendants" | "hourglass" | "close" | "everyone";

/** Bounded walks keep cycles and pedigree collapse from duplicating people. */
export function scopePrintPayload(payload: TreePayload, root: string, chart: PrintChart, up: number, down: number): TreePayload {
  if (chart === "everyone") return payload;
  const indexes = buildIndexes(payload);
  const ids = new Set([root]);
  function walk(edges: Map<string, string[]>, limit: number) {
    const seen = new Set([root]);
    const queue: Array<[string, number]> = [[root, 0]];
    for (let i = 0; i < queue.length; i++) {
      const [id, depth] = queue[i];
      if (limit !== 99 && depth >= limit) continue;
      for (const next of edges.get(id) ?? []) {
        if (seen.has(next)) continue;
        seen.add(next); ids.add(next); queue.push([next, depth + 1]);
      }
    }
  }
  if (chart !== "descendants") walk(indexes.parentsOf, chart === "close" ? 1 : up);
  if (chart !== "ancestors") walk(indexes.childrenOf, chart === "close" ? 1 : down);
  if (chart === "close") {
    for (const parent of indexes.parentsOf.get(root) ?? []) {
      for (const sibling of indexes.childrenOf.get(parent) ?? []) ids.add(sibling);
    }
  }
  if (chart !== "ancestors") {
    for (const id of [...ids]) for (const partner of indexes.partnersOf.get(id) ?? []) ids.add(partner);
  }
  return { ...payload, persons: payload.persons.filter(p => ids.has(p.id)), relations: payload.relations.filter(r => ids.has(r[0]) && ids.has(r[1])) };
}

export function printCardColors(style: PrintStyle = "classic", gender: string, root: boolean) {
  return {
    background: style === "sepia" ? (root ? "#eee1ca" : "#fffaf0") : root && style !== "mono" ? "#faf8f4" : "#ffffff",
    border: style === "mono" ? "#555555" : root ? "#b9b1a7" : "#ded9d3",
    accent: style === "mono" ? "#333333" : style === "sepia" ? "#967345" : gender === "M" ? "#3d5a80" : gender === "V" ? "#8c4a5e" : "#a8a29e",
  };
}
