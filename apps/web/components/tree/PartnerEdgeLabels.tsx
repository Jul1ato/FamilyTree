"use client";

import { memo, useMemo } from "react";
import type { TreeRelation } from "@/lib/tree/types";
import { CARD_DIMENSIONS } from "@/lib/tree/layout";
import { yearOf } from "@/lib/date";
import { useT } from "@/lib/i18n/context";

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
//
// Ended (divorced) partner edges — tuple slot 5, migration 0037 — get
// a "gesch./div. YYYY" label instead of "m." and, when the partners
// sit on the same row, a white-underlay + gray dashed restyle of the
// connector segment between the facing card edges. Overlay only; the
// underlying Connectors output and layout are untouched.

interface Props {
  nodes: readonly { id: string; x: number; y: number }[];
  relations: readonly TreeRelation[];
  width: number;
  height: number;
}

function PartnerEdgeLabelsImpl({ nodes, relations, width, height }: Props) {
  const t = useT();
  const { labels, endedSegments } = useMemo(() => {
    const nodeById = new Map(nodes.map((n) => [n.id, n]));
    const CARD_W = CARD_DIMENSIONS.CARD_W;
    const CARD_H = CARD_DIMENSIONS.CARD_H;

    const labels: Array<{ key: string; x: number; y: number; text: string }> = [];
    const endedSegments: Array<{ key: string; x1: number; y: number; x2: number }> = [];
    for (const r of relations) {
      const [p1, p2, kind, marriageDate, , endDate] = r;
      // kind 1 === partner. Lives-with (9) has no marriage info.
      if (kind !== 1) continue;
      // endDate: undefined/null = not ended; "" = ended, date unknown.
      const ended = endDate != null;
      if (!marriageDate && !ended) continue;
      const a = nodeById.get(p1);
      const b = nodeById.get(p2);
      if (!a || !b) continue;
      // Midpoint of the two card centers. Partners normally sit on
      // the same horizontal line so this lands on the connector; if
      // they're vertically offset, the label floats between them.
      const cx = (a.x + b.x) / 2 + CARD_W / 2;
      const cy = (a.y + b.y) / 2 + CARD_H / 2 - 4; // nudge up off the line
      let text: string | null = null;
      if (ended) {
        const endYear = yearOf(endDate);
        text = endYear ? `${t("divorcedAbbr")} ${endYear}` : t("divorcedAbbr");
      } else {
        const year = yearOf(marriageDate);
        // t("marriedAbbr") is "tr." in Dutch — the hardcoded "m." here
        // meant the canvas stayed English while the drawer next to it
        // said "tr.".
        if (year) text = `${t("marriedAbbr")} ${year}`;
      }
      if (text) labels.push({ key: `${p1}|${p2}`, x: cx, y: cy, text });

      if (ended && a.y === b.y) {
        // Same-row divorced couple: restyle the connector between the
        // facing card edges as gray dashed. Vertically-offset pairs get
        // the label only — their connector shape isn't a simple segment.
        const [left, right] = a.x < b.x ? [a, b] : [b, a];
        const x1 = left.x + CARD_W;
        const x2 = right.x;
        if (x2 > x1) {
          endedSegments.push({ key: `${p1}|${p2}`, x1, y: a.y + CARD_H / 2, x2 });
        }
      }
    }
    return { labels, endedSegments };
  }, [nodes, relations, t]);

  if (labels.length === 0 && endedSegments.length === 0) return null;

  return (
    <svg
      width={width}
      height={height}
      style={{ position: "absolute", left: 0, top: 0, pointerEvents: "none" }}
      aria-hidden
    >
      {endedSegments.map((s) => (
        <g key={`ended-${s.key}`}>
          <line x1={s.x1} y1={s.y} x2={s.x2} y2={s.y} stroke="#ffffff" strokeWidth={3} />
          <line
            x1={s.x1}
            y1={s.y}
            x2={s.x2}
            y2={s.y}
            stroke="#9ca3af"
            strokeWidth={1.5}
            strokeDasharray="4 3"
          />
        </g>
      ))}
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
