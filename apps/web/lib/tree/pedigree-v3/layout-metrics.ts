import { SLOT } from "./types";
import type { RoutedEdge } from "./edge-routing";
import type { TreeIndexes } from "../indexes";

// Layout metrics — pure, deterministic measurements over a placed
// layout. Milestone 0 of the placement refactor: these numbers lock in
// the CURRENT algorithm's behavior (see __tests__/layout-snapshot.test.ts)
// and give any future placement change a before/after scoreboard. This
// module only READS positions + routed edges + indexes; no layout module
// imports it, so it can never affect placement.

export interface LayoutMetrics {
  // Per parent-unit (single parent, or couple deduped via sorted-pair
  // key) distance in px between the unit's center and its placed
  // children's bbox center. The core "kids not under their parents"
  // quality number (screenshots 1.19/1.20/1.122).
  parentMisalignment: {
    max: number;
    mean: number;
    // Units misaligned by more than 1 px (integer-rounding slack).
    offCenterCount: number;
    unitCount: number;
  };
  // Sum of the horizontal extents of all `bus` edges, px. Longer buses
  // mean families stretched to reach displaced children.
  totalBusLength: number;
  // Drop-bends are the surgical detours emitted when a drop's natural x
  // collides with another family's vertical — more bends = more
  // collisions the router had to dodge.
  dropBendCount: number;
  // Per row (cards sharing a y): occupied row span minus
  // cardCount*SLOT_W — px of horizontal gap between cards. `total`
  // sums across rows; `maxRow` is the worst single row.
  deadSpace: { total: number; maxRow: number };
  // Card-extent bbox: right edge = max x + SLOT_W, bottom = max y + CARD_H.
  bboxW: number;
  bboxH: number;
  cardCount: number;
}

const HALF = SLOT.SLOT_W / 2;

// Round to 2 decimals so snapshot output is stable.
const round2 = (v: number): number => Math.round(v * 100) / 100;

// JSON.stringify with recursively sorted object keys — the canonical
// serialization used by the snapshot tests and the render scripts so
// metric blocks are byte-comparable across call sites.
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((v) => stableStringify(v)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const body = Object.keys(record)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableStringify(record[k])}`)
    .join(",");
  return `{${body}}`;
}

export function computeLayoutMetrics(
  positions:
    | Map<string, { x: number; y: number }>
    | Map<string, { x: number; y: number; gen: number }>,
  edges: RoutedEdge[],
  indexes: TreeIndexes
): LayoutMetrics {
  // ReadonlyMap is covariant in the value type, so both accepted map
  // shapes narrow to the {x, y} view we need.
  const pos: ReadonlyMap<string, { x: number; y: number }> = positions;
  const centerOf = (id: string): number => pos.get(id)!.x + HALF;

  // ── Parent misalignment ──────────────────────────────────────────
  // Build parent units. A couple (two placed partners sharing ≥1 placed
  // child) is ONE unit, measured against their shared children and
  // deduped via sorted-pair key. A placed parent with no such partner
  // is a solo unit measured against all of its placed children. A
  // parent with placed kids from multiple placed partners yields one
  // unit per couple.
  const units = new Map<string, { center: number; kids: string[] }>();
  for (const id of pos.keys()) {
    const kids = (indexes.childrenOf.get(id) ?? []).filter((c) => pos.has(c));
    if (kids.length === 0) continue;

    let inCouple = false;
    for (const partner of indexes.partnersOf.get(id) ?? []) {
      if (!pos.has(partner)) continue;
      const partnerKids = new Set(indexes.childrenOf.get(partner) ?? []);
      const shared = kids.filter((c) => partnerKids.has(c));
      if (shared.length === 0) continue;
      inCouple = true;
      const key = id < partner ? `${id}|${partner}` : `${partner}|${id}`;
      if (!units.has(key)) {
        units.set(key, {
          center: (centerOf(id) + centerOf(partner)) / 2,
          kids: shared,
        });
      }
    }
    if (!inCouple) units.set(id, { center: centerOf(id), kids });
  }

  let maxMis = 0;
  let sumMis = 0;
  let offCenterCount = 0;
  for (const unit of units.values()) {
    let min = Infinity;
    let max = -Infinity;
    for (const c of unit.kids) {
      const cx = centerOf(c);
      if (cx < min) min = cx;
      if (cx > max) max = cx;
    }
    const mis = Math.abs(unit.center - (min + max) / 2);
    if (mis > maxMis) maxMis = mis;
    sumMis += mis;
    if (mis > 1) offCenterCount++;
  }

  // ── Edge metrics ─────────────────────────────────────────────────
  // Bus points are flat [x1, y1, x2, y2]; extent is |x2 - x1|.
  let totalBusLength = 0;
  let dropBendCount = 0;
  for (const e of edges) {
    if (e.kind === "bus") {
      totalBusLength += Math.abs(e.points[2] - e.points[0]);
    } else if (e.kind === "drop-bend") {
      dropBendCount++;
    }
  }

  // ── Dead space per row + bbox extents ────────────────────────────
  const rows = new Map<number, { minX: number; maxX: number; count: number }>();
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of pos.values()) {
    const row = rows.get(p.y);
    if (row) {
      if (p.x < row.minX) row.minX = p.x;
      if (p.x > row.maxX) row.maxX = p.x;
      row.count++;
    } else {
      rows.set(p.y, { minX: p.x, maxX: p.x, count: 1 });
    }
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  let deadTotal = 0;
  let deadMaxRow = 0;
  for (const row of rows.values()) {
    const dead = row.maxX + SLOT.SLOT_W - row.minX - row.count * SLOT.SLOT_W;
    deadTotal += dead;
    if (dead > deadMaxRow) deadMaxRow = dead;
  }

  const empty = pos.size === 0;
  return {
    parentMisalignment: {
      max: round2(maxMis),
      mean: units.size === 0 ? 0 : round2(sumMis / units.size),
      offCenterCount,
      unitCount: units.size,
    },
    totalBusLength: round2(totalBusLength),
    dropBendCount,
    deadSpace: { total: round2(deadTotal), maxRow: round2(deadMaxRow) },
    bboxW: empty ? 0 : round2(maxX + SLOT.SLOT_W - minX),
    bboxH: empty ? 0 : round2(maxY + SLOT.CARD_H - minY),
    cardCount: pos.size,
  };
}
