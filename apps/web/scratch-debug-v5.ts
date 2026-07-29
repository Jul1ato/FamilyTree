// Temporary debug harness — delete before finishing.
import { computePedigreeLayoutV3 } from "./lib/tree/pedigree-v3";
import { cousins, largeSyntheticTree } from "./lib/tree/pedigree-v3/__tests__/fixtures";
import { assignGenerations } from "./lib/tree/pedigree-v3/layering";
import { classifyLineage } from "./lib/tree/pedigree-v3/lineage-roles";
import { placeV5 } from "./lib/tree/pedigree-v3/placement-v5";
import { placeV4 } from "./lib/tree/pedigree-v3/placement-v4";
import { resolveCollisions } from "./lib/tree/pedigree-v3/collision-resolution";
import { routeEdges } from "./lib/tree/pedigree-v3/edge-routing";
import { lintLayout } from "./lib/tree/pedigree-v3/layout-lint";

// ── Part 1: who is misaligned in cousins? ──────────────────────────
for (const placement of ["v4", "v5"] as const) {
  const fx = cousins();
  const layout = computePedigreeLayoutV3(fx.indexes, {
    focusedId: fx.focal,
    mode: "everyone",
    placement,
  });
  console.log(`\n=== cousins ${placement} ===`);
  const rows = new Map<number, string[]>();
  for (const [id, p] of layout.nodes) {
    const arr = rows.get(p.y) ?? [];
    arr.push(`${id}@${p.x}`);
    rows.set(p.y, arr);
  }
  for (const y of [...rows.keys()].sort((a, b) => a - b)) {
    console.log(
      `  y=${y}: ${rows.get(y)!.sort((a, b) => parseInt(a.split("@")[1]) - parseInt(b.split("@")[1])).join("  ")}`
    );
  }
  for (const [id, p] of layout.nodes) {
    const kids = (fx.indexes.childrenOf.get(id) ?? []).filter((c) => layout.nodes.has(c));
    if (!kids.length) continue;
    const cs = kids.map((c) => layout.nodes.get(c)!.x + 130);
    const bbox = (Math.min(...cs) + Math.max(...cs)) / 2;
    const mis = Math.abs(p.x + 130 - bbox);
    if (mis > 1) console.log(`  MIS ${id}: center ${p.x + 130} vs kids bbox ${bbox} (${mis}px)`);
  }
}

// ── Part 2: profile the 13k pipeline ───────────────────────────────
const fx = largeSyntheticTree();
console.log(`\n=== 13k profile (${fx.personCount} persons) ===`);
const allowed = new Set(fx.indexes.personById.keys());
let t = performance.now();
const gen = assignGenerations(fx.indexes, allowed, fx.focal);
console.log(`layering: ${(performance.now() - t).toFixed(1)}ms`);
t = performance.now();
const { roles } = classifyLineage(fx.indexes, fx.focal, allowed);
console.log(`roles: ${(performance.now() - t).toFixed(1)}ms`);
for (const [name, place] of [["v5", placeV5], ["v4", placeV4]] as const) {
  t = performance.now();
  const positions = place(fx.indexes, allowed, gen, roles, fx.focal);
  console.log(`place ${name}: ${(performance.now() - t).toFixed(1)}ms (${positions.size} placed)`);
  if (name === "v5") {
    t = performance.now();
    resolveCollisions(positions, new Set());
    console.log(`resolveCollisions: ${(performance.now() - t).toFixed(1)}ms`);
    t = performance.now();
    const edges = routeEdges(fx.indexes, positions);
    console.log(`routeEdges: ${(performance.now() - t).toFixed(1)}ms (${edges.length} edges)`);
    t = performance.now();
    lintLayout(positions, edges);
    console.log(`lint: ${(performance.now() - t).toFixed(1)}ms`);
  }
}

// ── Part 3: placeV5 stage breakdown via a manual re-run ────────────
import { placeDescendantOf, placeFocalGenSiblings, placeCousinSubtrees, placeSpouses } from "./lib/tree/pedigree-v3/placement-shared";
{
  const positions = new Map<string, { x: number; y: number }>();
  let t0 = performance.now();
  const tmp = new Map<string, { x: number; y: number }>();
  placeDescendantOf(fx.focal, 0, tmp, new Set(), fx.indexes, allowed, gen);
  const fdx = -(tmp.get(fx.focal)?.x ?? 0);
  for (const [id, p] of tmp) positions.set(id, { x: p.x + fdx, y: p.y });
  console.log(`v5 stage descendants: ${(performance.now() - t0).toFixed(1)}ms (${positions.size})`);
  t0 = performance.now();
  placeFocalGenSiblings(gen.get(fx.focal) ?? 0, fx.indexes, allowed, gen, roles, positions);
  console.log(`v5 stage focal sibs: ${(performance.now() - t0).toFixed(1)}ms`);
  // approximate rows+sweeps: rerun full placeV5 minus stages is hard; instead time cousins+spouses on this partial state after running real placeV5 for the rest.
  t0 = performance.now();
  placeCousinSubtrees(fx.indexes, allowed, gen, roles, positions, { trueOverlap: true });
  console.log(`v5 stage cousins (no ancestors placed — lower bound): ${(performance.now() - t0).toFixed(1)}ms (${positions.size})`);
  t0 = performance.now();
  placeSpouses(fx.indexes, allowed, roles, positions);
  console.log(`v5 stage spouses: ${(performance.now() - t0).toFixed(1)}ms (${positions.size})`);
}
