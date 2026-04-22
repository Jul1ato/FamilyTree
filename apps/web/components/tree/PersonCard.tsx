"use client";

import { memo, useState } from "react";
import type { TreePerson } from "@/lib/tree/types";
import { CARD_DIMENSIONS } from "@/lib/tree/layout";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

const { CARD_W, CARD_H } = CARD_DIMENSIONS;

function avatarPublicUrl(path: string): string {
  return createSupabaseBrowserClient()
    .storage.from("person-avatars")
    .getPublicUrl(path).data.publicUrl;
}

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
  // Track the specific avatarPath that failed to load, not a boolean.
  // When the path changes (e.g. after an avatar upload), brokenPath is
  // stale and imgBroken naturally becomes false — no effect needed.
  const [brokenPath, setBrokenPath] = useState<string | null>(null);
  const imgBroken = !!person.avatarPath && brokenPath === person.avatarPath;

  const borderColor =
    person.gender === "M"
      ? "border-l-blue-400"
      : person.gender === "V"
        ? "border-l-pink-400"
        : "border-l-neutral-300";

  const avatarUrl = person.avatarPath && !imgBroken
    ? avatarPublicUrl(person.avatarPath)
    : null;

  const initial = person.name?.[0]?.toUpperCase() ?? "?";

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
        "flex flex-row items-center gap-2 rounded bg-white px-2 text-left shadow-sm",
        "border border-neutral-200 border-l-4",
        borderColor,
        focused ? "ring-2 ring-neutral-900" : inLineage ? "ring-1 ring-amber-400" : "",
        "hover:z-10 hover:scale-[1.02] hover:shadow-md",
      ].join(" ")}
    >
      <div className="shrink-0 h-9 w-9 rounded-full overflow-hidden bg-neutral-100 flex items-center justify-center border border-neutral-200">
        {avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={avatarUrl}
            alt=""
            className="h-full w-full object-cover"
            onError={() => setBrokenPath(person.avatarPath)}
          />
        ) : (
          <span className="text-xs font-semibold text-neutral-400">{initial}</span>
        )}
      </div>
      <div className="flex flex-col min-w-0 flex-1 gap-0.5">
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
      </div>
    </button>
  );
}

export const PersonCard = memo(PersonCardImpl);
