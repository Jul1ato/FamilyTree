// Grid hash for viewport culling. At 13k people the linear
// `for (const [id, n] of layout.nodes)` scan in FamilyTreeViewerV6
// runs once per culling tick (now ~6 Hz during pan, see GESTURE_CULL_MS);
// at zoom 1.0 it iterates 13k nodes only to keep 50–150. This index lets
// the cull touch only nodes in cells overlapping the viewport.
//
// Each card occupies SLOT.CARD_W × SLOT.CARD_H starting at (node.x +
// slotPad, node.y). Cells are 512 px on a side — small enough that a
// zoomed-in viewport (≤1400 px wide on screen at scale 1 → 1400 canvas
// px) hits 3–4 cells, large enough to keep total cell count bounded at
// any reasonable bbox.

export interface GridIndex {
  cellSize: number;
  cols: number;
  rows: number;
  originX: number;
  originY: number;
  // cells[row * cols + col] = list of node ids whose card bbox
  // overlaps this cell. Cards spanning a cell boundary appear in
  // every cell they touch (rare since cards are 210×70 and cells are
  // 512, but possible at boundaries).
  cells: string[][];
}

const DEFAULT_CELL_SIZE = 512;

export function buildGridIndex(
  nodes: Map<string, { x: number; y: number }>,
  cardW: number,
  cardH: number,
  slotPad: number,
  bboxW: number,
  bboxH: number,
  cellSize: number = DEFAULT_CELL_SIZE,
): GridIndex {
  // Origin at (0, 0) — the layout's bbox is already normalised there by
  // computePedigreeLayoutV3 (see index.ts:313-324). If that ever changes
  // we'd want to seed originX/Y from the actual bbox.x/y.
  const cols = Math.max(1, Math.ceil((bboxW + slotPad * 2) / cellSize));
  const rows = Math.max(1, Math.ceil((bboxH + cardH) / cellSize));
  const cells: string[][] = new Array(cols * rows);
  for (let i = 0; i < cells.length; i++) cells[i] = [];

  for (const [id, n] of nodes) {
    const left = n.x + slotPad;
    const top = n.y;
    const right = left + cardW;
    const bottom = top + cardH;
    const c0 = Math.max(0, Math.floor(left / cellSize));
    const c1 = Math.min(cols - 1, Math.floor(right / cellSize));
    const r0 = Math.max(0, Math.floor(top / cellSize));
    const r1 = Math.min(rows - 1, Math.floor(bottom / cellSize));
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        cells[r * cols + c].push(id);
      }
    }
  }
  return { cellSize, cols, rows, originX: 0, originY: 0, cells };
}

// Iterates ids whose card bbox MAY overlap the query rect. Callers
// must still do the precise rect test (a card in cell X might not
// actually intersect the query if the query only clips a corner).
// Yields duplicates for cards spanning multiple visible cells; the
// caller's existing person-lookup loop is idempotent, so dedup costs
// more than just skipping the dup. If that ever changes, swap to a
// Set + frame counter.
export function* queryGrid(
  idx: GridIndex,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
): Generator<string> {
  const { cellSize, cols, rows, cells } = idx;
  const c0 = Math.max(0, Math.floor(minX / cellSize));
  const c1 = Math.min(cols - 1, Math.floor(maxX / cellSize));
  const r0 = Math.max(0, Math.floor(minY / cellSize));
  const r1 = Math.min(rows - 1, Math.floor(maxY / cellSize));
  if (c1 < c0 || r1 < r0) return;
  for (let r = r0; r <= r1; r++) {
    const rowBase = r * cols;
    for (let c = c0; c <= c1; c++) {
      const cell = cells[rowBase + c];
      for (let i = 0; i < cell.length; i++) yield cell[i];
    }
  }
}
