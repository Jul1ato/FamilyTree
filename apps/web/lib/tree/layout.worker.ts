// Layout + lineage computation in a Web Worker so the main thread
// stays responsive during focus changes on large trees. The 13k-person
// reference tree takes ~100-200ms to run calcTree + BFS window; lineage
// traversal adds 5-15ms on deep ancestries — enough to feel as a
// stutter when clicking a person. Delegating this to a worker keeps
// the UI frame-rate stable while the new layout is computed in parallel.
//
// Protocol
//   main → worker  { type: "init",    payload }
//   main → worker  { type: "compute", id, focusedId, gensUp, gensDown }
//   main → worker  { type: "lineage", id, focusedId }
//   worker → main  { type: "layout",  id, layout }
//   worker → main  { type: "lineage", id, ids }
//
// The worker keeps its own copy of the built indexes so that focus
// changes don't have to re-serialize ~35k Map entries on every click.
// Main thread also keeps indexes for person lookups and drawer
// relations — duplicating them is fine on typical desktop/mobile RAM.

import { buildIndexes, type TreeIndexes } from "./indexes";
import { computeLayout, type TreeLayout } from "./layout";
import type { TreePayload } from "./types";

type InMsg =
  | { type: "init"; payload: TreePayload }
  | { type: "compute"; id: number; focusedId: string; gensUp: number; gensDown: number }
  | { type: "lineage"; id: number; focusedId: string };

export type OutMsg =
  | { type: "layout"; id: number; layout: TreeLayout }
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
  if (msg.type === "lineage") {
    if (!indexes) return;
    const ids = lineageIds(indexes, msg.focusedId);
    // Echo focusedId so the main thread can match the response to the
    // currently-focused person and ignore stale replies for older focus.
    const out: OutMsg = { type: "lineage", id: msg.id, focusedId: msg.focusedId, ids };
    (self as unknown as Worker).postMessage(out);
  }
});
