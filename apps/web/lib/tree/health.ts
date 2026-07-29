import type { TreeIndexes } from "./indexes";

// Dedicated ancestor walker for the health report. Deliberately NOT
// `walkAncestors` from pedigree-v3/lineage-roles.ts: that helper is
// module-private, its "side" is parent-array-order (left/right) rather
// than maternal/paternal, and its first-win BFS drops the second line
// on pedigree collapse — exactly the case the health report needs to
// surface ("this ancestor shows up on both sides").

export type AncestorLine = "maternal" | "paternal" | "unknown";

export interface AncestorInfo {
  depth: number;
  lines: Set<AncestorLine>;
}

function lineFromGender(gender: string | undefined): AncestorLine {
  if (gender === "V") return "maternal";
  if (gender === "M") return "paternal";
  return "unknown";
}

// BFS up from focalId via parentsOf. Seeds the line from each parent's
// own gender (not array order), then propagates that line to everyone
// reachable above them. On revisiting an already-seen ancestor, merges
// in the new line and keeps the smaller depth — this is what correctly
// surfaces an ancestor reachable through both the maternal and
// paternal side as "both lines" instead of silently dropping one.
export function collectAncestors(
  indexes: TreeIndexes,
  focalId: string
): Map<string, AncestorInfo> {
  const result = new Map<string, AncestorInfo>();
  result.set(focalId, { depth: 0, lines: new Set() });

  const queue: Array<{ id: string; depth: number; line: AncestorLine }> = [];
  for (const parentId of indexes.parentsOf.get(focalId) ?? []) {
    const line = lineFromGender(indexes.personById.get(parentId)?.gender);
    queue.push({ id: parentId, depth: 1, line });
  }

  while (queue.length) {
    const { id, depth, line } = queue.shift()!;
    const existing = result.get(id);

    if (existing) {
      const hadLine = existing.lines.has(line);
      const improvedDepth = depth < existing.depth;
      if (hadLine && !improvedDepth) continue; // nothing new — cycle guard
      existing.lines.add(line);
      if (improvedDepth) existing.depth = depth;
    } else {
      result.set(id, { depth, lines: new Set([line]) });
    }

    for (const parentId of indexes.parentsOf.get(id) ?? []) {
      queue.push({ id: parentId, depth: depth + 1, line });
    }
  }

  return result;
}
