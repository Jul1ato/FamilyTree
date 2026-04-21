"use client";

import { memo } from "react";
import type { TreePerson } from "@/lib/tree/types";
import { CARD_DIMENSIONS } from "@/lib/tree/layout";

const { CARD_W, CARD_H } = CARD_DIMENSIONS;

interface Props {
  person: TreePerson;
  x: number;
  y: number;
  focused: boolean;
  inLineage: boolean;
  dimmed: boolean;
  onFocus: (id: string) => void;
}

function PersonCardImpl({ person, x, y, focused, inLineage, dimmed, onFocus }: Props) {
  const borderColor =
    person.gender === "M"
      ? "border-l-blue-400"
      : person.gender === "V"
        ? "border-l-pink-400"
        : "border-l-neutral-300";

  return (
    <button
      type="button"
      onClick={() => onFocus(person.id)}
      style={{
        position: "absolute",
        left: x,
        top: y,
        width: CARD_W,
        height: CARD_H,
        opacity: dimmed ? 0.25 : 1,
        transition: "opacity 120ms ease",
      }}
      className={[
        "flex flex-col items-start justify-center gap-0.5 rounded bg-white px-3 text-left shadow-sm",
        "border border-neutral-200 border-l-4",
        borderColor,
        focused ? "ring-2 ring-neutral-900" : inLineage ? "ring-1 ring-amber-400" : "",
        "hover:z-10 hover:scale-[1.02] hover:shadow-md",
      ].join(" ")}
    >
      <div className="w-full truncate text-sm font-medium leading-tight">
        {person.name || "(unnamed)"}
      </div>
      <div className="flex w-full items-center justify-between gap-2 text-xs text-neutral-500">
        <span className="truncate">
          {person.birth ? `b. ${person.birth}` : null}
          {person.birth && person.death ? " · " : null}
          {person.death ? `d. ${person.death}` : null}
        </span>
        <span className="uppercase tracking-wide">{person.gender === "X" ? "" : person.gender}</span>
      </div>
    </button>
  );
}

export const PersonCard = memo(PersonCardImpl);
