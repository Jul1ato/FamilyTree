"use client";

import { memo, useState } from "react";
import type { TreePerson } from "@/lib/tree/types";
import { avatarPublicUrl } from "@/lib/tree/avatar-url";
import { yearOf } from "@/lib/date";

// Positioning and hover effects live on the wrapper div in
// FamilyTreeViewer so each card has a real layout box that
// `content-visibility: auto` can cull on. Scale-on-hover must also be
// on the wrapper because content-visibility implies paint containment
// at the card level.

interface Props {
  person: TreePerson;
  focused: boolean;
  inLineage: boolean;
  dimmed: boolean;
  onFocus: (id: string) => void;
}

function PersonCardImpl({ person, focused, inLineage, dimmed, onFocus }: Props) {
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

  // Prefer the precomputed URL from normalizeTreePayload; fall back to
  // building it on the fly for stale IDB entries cached before the
  // avatarUrl field existed, or for optimistic patches that only set
  // avatarPath locally.
  const avatarUrl = imgBroken
    ? null
    : person.avatarUrl ?? avatarPublicUrl(person.avatarPath);

  const initial = person.name?.[0]?.toUpperCase() ?? "?";

  const hidden = !!person.hidden;

  const birthYear = yearOf(person.birth);
  const deathYear = yearOf(person.death);

  return (
    <button
      type="button"
      onClick={() => onFocus(person.id)}
      style={{
        width: "100%",
        height: "100%",
        // Hidden persons render further desaturated so they're
        // visually distinct from a merely dimmed (out-of-lineage) card.
        opacity: dimmed ? 0.25 : hidden ? 0.5 : 1,
        transition: "opacity 120ms ease",
      }}
      className={[
        "flex flex-row items-center gap-2 rounded bg-white px-2 text-left shadow-sm",
        "border border-neutral-200 border-l-4",
        borderColor,
        focused ? "ring-2 ring-neutral-900" : inLineage ? "ring-1 ring-amber-400" : "",
        hidden ? "border-dashed bg-neutral-50" : "",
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
        <div className="flex w-full items-center gap-1 truncate text-sm font-medium leading-tight">
          <span className="truncate">{person.name || "(unnamed)"}</span>
          {hidden ? (
            <span className="shrink-0 rounded bg-neutral-200 px-1 text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
              hidden
            </span>
          ) : null}
        </div>
        <div className="flex w-full items-center justify-between gap-2 text-xs text-neutral-500">
          <span className="truncate">
            {birthYear ? `b. ${birthYear}` : null}
            {birthYear && deathYear ? " · " : null}
            {deathYear ? `d. ${deathYear}` : null}
          </span>
          <span className="uppercase tracking-wide">{person.gender === "X" ? "" : person.gender}</span>
        </div>
      </div>
    </button>
  );
}

export const PersonCard = memo(PersonCardImpl);
