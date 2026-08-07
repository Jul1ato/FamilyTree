// Layout + lineage computation in a Web Worker so the main thread
// stays responsive during focus changes on large trees. The 13k-person
// reference tree takes ~100-200ms to run calcTree + BFS window; lineage
// traversal adds 5-15ms on deep ancestries — enough to feel as a
// stutter when clicking a person. Delegating this to a worker keeps
// the UI frame-rate stable while the new layout is computed in parallel.
//
// Protocol
//   main → worker  { type: "init",       payload }
//   main → worker  { type: "compute",    id, focusedId, gensUp, gensDown }
//   main → worker  { type: "compute-v3", id, focusedId, mode, gensUp, gensDown }
//   main → worker  { type: "lineage",    id, focusedId }
//   worker → main  { type: "layout",     id, layout }     // framework
//   worker → main  { type: "layout-v3",  id, layout }     // pedigree-v3
//   worker → main  { type: "lineage",    id, ids }
//
// Two compute paths share the same worker so the framework viewer and
// V6 viewer don't each pay the cost of booting a separate worker. The
// worker keeps its own copy of the built indexes so that focus changes
// don't have to re-serialize ~35k Map entries on every click.

import { buildIndexes, type TreeIndexes } from "./indexes";
import { computeLayout, type TreeLayout } from "./layout";
import {
  computePedigreeLayoutV3,
  SLOT,
  type FilterMode,
  type PackingMode,
  type PedigreeV3Layout,
  type PlacementVersion,
} from "./pedigree-v3";
import { buildGridIndex, type GridIndex } from "./pedigree-v3/spatial-index";
import type { TreePayload } from "./types";

type InMsg =
  | { type: "init"; payload: TreePayload }
  | { type: "compute"; id: number; focusedId: string; gensUp: number; gensDown: number }
  | {
      type: "compute-v3";
      id: number;
      focusedId: string;
      mode: FilterMode;
      gensUp: number;
      gensDown: number;
      // Optional placement-algorithm override (V5 rollout A/B);
      // omitted → pipeline default.
      placement?: PlacementVersion;
      // Optional leftover-component packing override ("everyone" mode
      // only); omitted → pipeline default ("on").
      packing?: PackingMode;
    }
  | { type: "lineage"; id: number; focusedId: string };

export type OutMsg =
  | { type: "layout"; id: number; layout: TreeLayout }
  | { type: "layout-v3"; id: number; layout: PedigreeV3Layout; grid: GridIndex }
  | { type: "lineage"; id: number; focusedId: string; ids: string[] };

let indexes: TreeIndexes | null = null;

function lineageIds(idx: TreeIndexes, rootId: string): string[] {
  const out = new Set<string>();
  const up: string[] = [rootId];
  while (up.length) {
    const id = up.pop()!;
    if (out.has(id)) continue;
    out.add(id);
    for (const pid of idx.parentsOf.get(id) ?? []) up.push(pid);
  }
  const down: string[] = [rootId];
  while (down.length) {
    const id = down.pop()!;
    if (out.has(id) && id !== rootId) continue;
    out.add(id);
    for (const cid of idx.childrenOf.get(id) ?? []) down.push(cid);
  }
  return Array.from(out);
}

self.addEventListener("message", (ev: MessageEvent<InMsg>) => {
  const msg = ev.data;
  if (msg.type === "init") {
    indexes = buildIndexes(msg.payload);
    return;
  }
  if (msg.type === "compute") {
    if (!indexes) return;
    const layout = computeLayout(indexes, msg.focusedId, msg.gensUp, msg.gensDown);
    const out: OutMsg = { type: "layout", id: msg.id, layout };
    (self as unknown as Worker).postMessage(out);
    return;
  }
  if (msg.type === "compute-v3") {
    if (!indexes) return;
    const layout = computePedigreeLayoutV3(indexes, {
      focusedId: msg.focusedId,
      mode: msg.mode,
      gensUp: msg.gensUp,
      gensDown: msg.gensDown,
      placement: msg.placement,
      packing: msg.packing,
    });
    // Build a grid spatial index in the same worker tick so the main
    // thread never sees the O(nodes) build cost. Cell size 512 px is
    // tuned for the 210×70 card / 260×200 slot geometry.
    const slotPad = (SLOT.SLOT_W - SLOT.CARD_W) / 2;
    const grid = buildGridIndex(
      layout.nodes,
      SLOT.CARD_W,
      SLOT.CARD_H,
      slotPad,
      layout.bbox.w,
      layout.bbox.h,
    );
    const out: OutMsg = { type: "layout-v3", id: msg.id, layout, grid };
    (self as unknown as Worker).postMessage(out);
    return;
  }
  if (msg.type === "lineage") {
    if (!indexes) return;
    const ids = lineageIds(indexes, msg.focusedId);
    // Echo focusedId so the main thread can match the response to the
    // currently-focused person and ignore stale replies for older focus.
    const out: OutMsg = { type: "lineage", id: msg.id, focusedId: msg.focusedId, ids };
    (self as unknown as Worker).postMessage(out);
  }
});
