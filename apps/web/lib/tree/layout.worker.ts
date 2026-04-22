// Layout computation in a Web Worker so the main thread stays
// responsive during focus changes on large trees. The 13k-person
// reference tree takes ~100-200ms to run calcTree + BFS window —
// enough to feel as a stutter when clicking a person. Delegating
// this to a worker keeps the UI frame-rate stable while the new
// layout is computed in parallel.
//
// Protocol
//   main → worker  { type: "init",    payload: TreePayload }
//   main → worker  { type: "compute", id, focusedId, gensUp, gensDown }
//   worker → main  { type: "layout",  id, layout }
//
// The worker keeps its own copy of the built indexes so that focus
// changes don't have to re-serialize ~35k Map entries on every click.
// Main thread also keeps indexes for its own use (lineage, person
// lookups) — duplicating them is fine on typical desktop/mobile RAM.

import { buildIndexes, type TreeIndexes } from "./indexes";
import { computeLayout, type TreeLayout } from "./layout";
import type { TreePayload } from "./types";

type InMsg =
  | { type: "init"; payload: TreePayload }
  | { type: "compute"; id: number; focusedId: string; gensUp: number; gensDown: number };

export type OutMsg = { type: "layout"; id: number; layout: TreeLayout };

let indexes: TreeIndexes | null = null;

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
  }
});
