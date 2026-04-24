"use client";

import { memo, useMemo } from "react";
import type { TreeRelation } from "@/lib/tree/types";
import { CARD_DIMENSIONS } from "@/lib/tree/layout";
import { yearOf } from "@/lib/date";

// Separate overlay that draws a subtle year label at the midpoint
// between two partnered cards. Can't piggy-back on the Connector
// elements rendered by Connectors.tsx because the `relatives-tree`
// library's Connector tuple is [x1, y1, x2, y2] — bare coordinates
// with no relation metadata, so there's no way to know which
// connector is the partner edge vs a parent/child line.
//
// Instead we match our own TreeRelation list (which carries the
// marriage_date on partner kinds) against the layout.nodes positions
// and render labels directly. Same SVG overlay pattern as Connectors,
// positioned identically and non-interactive (pointerEvents: none).

interface Props {
  nodes: readonly { id: string; x: number; y: number }[];
  relations: readonly TreeRelation[];
  width: number;
  height: number;
}

function PartnerEdgeLabelsImpl({ nodes, relations, width, height }: Props) {
  const labels = useMemo(() => {
    const nodeById = new Map(nodes.map((n) => [n.id, n]));
    const CARD_W = CARD_DIMENSIONS.CARD_W;
    const CARD_H = CARD_DIMENSIONS.CARD_H;

    const out: Array<{ key: string; x: number; y: number; text: string }> = [];
    for (const r of relations) {
      const [p1, p2, kind, marriageDate] = r;
      // kind 1 === partner. Lives-with (9) has no marriage info.
      if (kind !== 1) continue;
      if (!marriageDate) continue;
      const a = nodeById.get(p1);
      const b = nodeById.get(p2);
      if (!a || !b) continue;
      // Midpoint of the two card centers. Partners normally sit on
      // the same horizontal line so this lands on the connector; if
      // they're vertically offset, the label floats between them.
      const cx = (a.x + b.x) / 2 + CARD_W / 2;
      const cy = (a.y + b.y) / 2 + CARD_H / 2 - 4; // nudge up off the line
      const year = yearOf(marriageDate);
      if (!year) continue;
      out.push({ key: `${p1}|${p2}`, x: cx, y: cy, text: `m. ${year}` });
    }
    return out;
  }, [nodes, relations]);

  if (labels.length === 0) return null;

  return (
    <svg
      width={width}
      height={height}
      style={{ position: "absolute", left: 0, top: 0, pointerEvents: "none" }}
      aria-hidden
    >
      {labels.map((l) => (
        <text
          key={l.key}
          x={l.x}
          y={l.y}
          textAnchor="middle"
          fill="#6b7280"
          fontSize={10}
          fontWeight={500}
          // Faint white halo keeps the label legible when it lands
          // on top of the connector line.
          stroke="#ffffff"
          strokeWidth={3}
          strokeLinejoin="round"
          paintOrder="stroke"
        >
          {l.text}
        </text>
      ))}
    </svg>
  );
}

export const PartnerEdgeLabels = memo(PartnerEdgeLabelsImpl);
