"use client";

import { memo } from "react";
import type { Connector } from "relatives-tree/lib/types";
import { LAYOUT_UNITS } from "@/lib/tree/layout";

const { HALF_W, HALF_H } = LAYOUT_UNITS;

interface Props {
  connectors: readonly Connector[];
  width: number;
  height: number;
}

function ConnectorsImpl({ connectors, width, height }: Props) {
  return (
    <svg
      width={width}
      height={height}
      style={{ position: "absolute", left: 0, top: 0, pointerEvents: "none" }}
      aria-hidden
    >
      {connectors.map((c, i) => {
        const [x1, y1, x2, y2] = c;
        return (
          <line
            key={i}
            x1={x1 * HALF_W}
            y1={y1 * HALF_H}
            x2={x2 * HALF_W}
            y2={y2 * HALF_H}
            stroke="#cbd5e1"
            strokeWidth={1.5}
            strokeLinecap="round"
          />
        );
      })}
    </svg>
  );
}

export const Connectors = memo(ConnectorsImpl);
