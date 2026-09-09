import type { PrintStyle, PrintFacts } from "./print-options";
import type { TreeIndexes } from "./indexes";
import {
  computePedigreeLayoutV3,
  computeRelatedSet,
  SLOT,
  type FilterMode,
  type PlacementVersion,
} from "./pedigree-v3";
import { buildEdgePaths } from "./pedigree-v3/edge-paths";
import { yearOf } from "../date";

// The chart, reduced to what a sheet of paper needs: absolute rectangles
// and path strings. Nothing here knows about React, hover, zoom, culling
// or the drawer — the print page and the share page both render this and
// nothing else, which is why they can be plain server components with no
// client bundle at all.
//
// Everything is laid out by the same pipeline the viewer uses. A printed
// chart that arranged itself differently from the screen would be a
// second layout engine, and the pedigree layout is hard enough to keep
// correct once.

export interface PrintCard {
  id: string;
  name: string;
  /** "1902–1978", "1902–", "–1978", or "" — the same span the card shows. */
  dates: string;
  /** "M" | "V" | anything else, which renders as the neutral accent. */
  gender: string;
  left: number;
  top: number;
}

// Path data and label positions are in raw LAYOUT coordinates, not the
// card coordinates above — the renderer puts them in one <g> translated
// by PRINT_PATH_OFFSET rather than rewriting tens of thousands of
// characters of path string to move them 24 px.
export interface PrintPathGroup {
  /** Joined `d` for every solid family connector. */
  family: string;
  /** Joined `d` for the dashed partner / cross-generation lines. */
  dashed: string;
  /** Joined `d` for partnerships recorded as ended. */
  ended: string;
  /** Midpoint labels for those, e.g. "1974". */
  endedLabels: Array<{ x: number; y: number; year: string | null }>;
}

export interface PrintModelOk {
  kind: "ok";
  style?: PrintStyle;
  cards: PrintCard[];
  paths: PrintPathGroup;
  width: number;
  height: number;
  /** The person the chart is about, and their first partner if any. */
  rootId: string;
  rootName: string;
  partnerName: string | null;
  personCount: number;
  genSpan: number;
}

export interface PrintModelTooLarge {
  kind: "too-large";
  personCount: number;
}

export interface PrintModelEmpty {
  kind: "empty";
}

export type PrintModel = PrintModelOk | PrintModelTooLarge | PrintModelEmpty;

// Above this, a chart stops being a document. 600 cards is already four
// or five A4 sheets at a legible scale; "everyone" on a large tree is
// thousands, and the honest answer to that request is to say so rather
// than to spend a minute of server time producing something nobody can
// read. The check runs on the FILTER, before any layout work, so an
// impossible request costs a set walk and not a solve.
export const PRINT_MAX_CARDS = 600;

const SLOT_PAD = (SLOT.SLOT_W - SLOT.CARD_W) / 2;
// Breathing room around the outermost cards so a border isn't flush with
// the paper's own margin.
const MARGIN = 24;

export interface BuildPrintModelOpts {
  style?: PrintStyle;
  facts?: PrintFacts;
  focusedId: string;
  mode: FilterMode;
  gensUp?: number;
  gensDown?: number;
  placement?: PlacementVersion;
  /** Test seam. Production always uses PRINT_MAX_CARDS. */
  maxCards?: number;
}

export function buildPrintModel(
  indexes: TreeIndexes,
  opts: BuildPrintModelOpts
): PrintModel {
  const { focusedId, mode, gensUp, gensDown } = opts;
  const maxCards = opts.maxCards ?? PRINT_MAX_CARDS;

  const root = indexes.personById.get(focusedId);
  if (!root) return { kind: "empty" };

  const allowed = computeRelatedSet(indexes, focusedId, mode, {
    gensUp,
    gensDown,
  });
  if (allowed.size > maxCards) {
    return { kind: "too-large", personCount: allowed.size };
  }

  const layout = computePedigreeLayoutV3(indexes, {
    focusedId,
    mode,
    gensUp,
    gensDown,
    placement: opts.placement,
  });
  if (layout.nodes.size === 0) return { kind: "empty" };

  const cards: PrintCard[] = [];
  let maxRight = 0;
  let maxBottom = 0;
  for (const [id, n] of layout.nodes) {
    const p = indexes.personById.get(id);
    // A node with no person record is a stale id, not a person — the
    // same rule the viewer's cull applies. On paper a blank rectangle
    // would be indistinguishable from a person nobody knows anything
    // about, which is a thing this app genuinely records.
    if (!p) continue;
    const left = n.x + SLOT_PAD + MARGIN;
    const top = n.y + MARGIN;
    cards.push({
      id,
      name: p.name || "",
      dates: opts.facts === "names"
        ? ""
        : opts.facts === "birth"
          ? (yearOf(p.birth) ? `* ${yearOf(p.birth)}` : "")
          : opts.facts === "death"
            ? (yearOf(p.death) ? `† ${yearOf(p.death)}` : "")
            : lifespan(p.birth, p.death),
      gender: p.gender,
      left,
      top,
    });
    if (left + SLOT.CARD_W > maxRight) maxRight = left + SLOT.CARD_W;
    if (top + SLOT.CARD_H > maxBottom) maxBottom = top + SLOT.CARD_H;
  }
  if (cards.length === 0) return { kind: "empty" };

  const built = buildEdgePaths(layout.edges);
  const paths: PrintPathGroup = {
    family: built.familyPaths.map((f) => f.d).join(" "),
    dashed: [built.partnerThin, built.crossGen, built.longBusCurves]
      .filter(Boolean)
      .join(" "),
    ended: built.endedPartner,
    endedLabels: built.endedLabels,
  };

  // The first partner, for the heading. "Descendants of Truus" is a
  // strange thing to hand her husband's side of the family; naming both
  // is what makes the sheet recognisable to the people receiving it.
  const partnerId = (indexes.partnersOf.get(focusedId) ?? []).find((id) =>
    layout.nodes.has(id)
  );
  const partner = partnerId ? indexes.personById.get(partnerId) : undefined;

  return {
    kind: "ok",
    style: opts.style,
    cards,
    paths,
    width: Math.round(maxRight + MARGIN),
    height: Math.round(maxBottom + MARGIN),
    rootId: focusedId,
    rootName: root.name || "",
    partnerName: partner?.name || null,
    personCount: cards.length,
    genSpan: layout.genSpan,
  };
}

/** Card rectangles, for the page planner deciding where it may cut. */
export function chartBlocks(model: PrintModelOk) {
  return model.cards.map((c) => ({
    x: c.left,
    y: c.top,
    width: SLOT.CARD_W,
    height: SLOT.CARD_H,
  }));
}

// The edge paths are built from unshifted layout coordinates, so they
// need the same MARGIN the cards got. Applied as an SVG transform rather
// than by rewriting every `d` string — one attribute against tens of
// thousands of characters of path data.
export const PRINT_PATH_OFFSET = MARGIN;

function lifespan(
  birth: string | null | undefined,
  death: string | null | undefined
): string {
  const b = yearOf(birth);
  const d = yearOf(death);
  if (b && d) return `${b}–${d}`;
  if (b) return `${b}–`;
  if (d) return `–${d}`;
  return "";
}
