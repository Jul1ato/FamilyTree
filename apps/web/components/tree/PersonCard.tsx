"use client";

import { memo, useState } from "react";
import type { TreePerson } from "@/lib/tree/types";
import { avatarPublicUrl } from "@/lib/tree/avatar-url";
import { yearOf } from "@/lib/date";

// Positioning and hover effects live on the wrapper div in
// FamilyTreeViewer so each card has a real layout box of its own.
// (That wrapper used to carry `content-visibility: auto`; it no longer
// does — its relevancy check lagged the composited pan transform by a
// frame and blanked cards mid-drag. Culling is done in JS instead. The
// split is still the right shape, so it stays.)

interface Props {
  person: TreePerson;
  focused: boolean;
  inLineage: boolean;
  dimmed: boolean;
  onFocus: (id: string) => void;
  /** Unreviewed Vondsten finds for this person. Undefined/0 shows nothing
   *  — the dot is a "something's here", not a running total. */
  hintCount?: number;
  /** Passed in rather than looked up here so this memoized leaf stays
   *  i18n-free, same reasoning as every other label on this card. */
  hintCountLabel?: string;
}

// Heritage palette: deep slate-blue for male, deep wine for female.
// Saturated enough to read at a glance across a 13k-card mosaic but
// rooted in genealogy / archive aesthetics — not the bright blue/pink
// "playground" duo. Each gender gets layered cues:
//   - `bar`: the full-height accent stripe at the leading edge
//   - `wash`: the card's bottom-gradient stop, a faint colored tint
//   - `avatarBg`: the placeholder avatar's tinted backdrop
//   - `dot`: the small marker in the date row
const ACCENT: Record<
  TreePerson["gender"],
  { bar: string; wash: string; avatarBg: string; dot: string; initial: string }
> = {
  M: {
    bar: "linear-gradient(180deg, #4a6b94 0%, #324a6a 100%)",
    wash: "#eef3fa",
    avatarBg: "linear-gradient(135deg, #e3ecf6 0%, #c9d8ea 100%)",
    dot: "#3a5474",
    initial: "#324a6a",
  },
  V: {
    bar: "linear-gradient(180deg, #a14a63 0%, #7a3247 100%)",
    wash: "#faecf0",
    avatarBg: "linear-gradient(135deg, #f3dde4 0%, #e3bfcc 100%)",
    dot: "#8e3a52",
    initial: "#7a3247",
  },
  X: {
    bar: "linear-gradient(180deg, #a8a29e 0%, #78716c 100%)",
    wash: "#f5f5f4",
    avatarBg: "linear-gradient(135deg, #f5f5f4 0%, #e7e5e4 100%)",
    dot: "#78716c",
    initial: "#57534e",
  },
};

const SHADOW_DEFAULT =
  "0 1px 1px rgba(15, 23, 42, 0.04), 0 4px 10px -4px rgba(15, 23, 42, 0.06)";
const SHADOW_LINEAGE =
  "0 0 0 1px rgba(180, 130, 50, 0.55), 0 1px 2px rgba(15, 23, 42, 0.04), 0 6px 14px -6px rgba(15, 23, 42, 0.10)";
const SHADOW_FOCUSED =
  "0 0 0 1.5px #0f172a, 0 0 0 4px rgba(15, 23, 42, 0.07), 0 12px 24px -10px rgba(15, 23, 42, 0.30), 0 1px 2px rgba(15, 23, 42, 0.06)";

const AVATAR_RING =
  "inset 0 0 0 1px rgba(15, 23, 42, 0.08), 0 1px 1px rgba(15, 23, 42, 0.04)";

function PersonCardImpl({
  person,
  focused,
  inLineage,
  dimmed,
  onFocus,
  hintCount,
  hintCountLabel,
}: Props) {
  // Track the specific avatarPath that failed to load, not a boolean.
  // When the path changes (e.g. after an avatar upload), brokenPath is
  // stale and imgBroken naturally becomes false — no effect needed.
  const [brokenPath, setBrokenPath] = useState<string | null>(null);
  const imgBroken = !!person.avatarPath && brokenPath === person.avatarPath;

  // Prefer the precomputed URL from normalizeTreePayload; fall back to
  // building it on the fly for stale IDB entries cached before the
  // avatarUrl field existed, or for optimistic patches that only set
  // avatarPath locally.
  const avatarUrl = imgBroken
    ? null
    : person.avatarUrl ?? avatarPublicUrl(person.avatarPath);

  const accent = ACCENT[person.gender] ?? ACCENT.X;
  const initial = person.name?.[0]?.toUpperCase() ?? "?";
  const hidden = !!person.hidden;

  const birthYear = yearOf(person.birth);
  const deathYear = yearOf(person.death);
  // En-dash year span. "1942–2018" complete, "1942–" living, "–2018"
  // unknown birth. Lifespan reads at a glance without "b./d." prefixes.
  const dateLine =
    birthYear && deathYear
      ? `${birthYear}–${deathYear}`
      : birthYear
        ? `${birthYear}–`
        : deathYear
          ? `–${deathYear}`
          : "";

  // Card background: white at the top fading into the gender wash at
  // the bottom. Hidden persons skip the wash so they read as inactive.
  const cardBg = hidden
    ? "linear-gradient(180deg, #fafaf9 0%, #f5f5f4 100%)"
    : `linear-gradient(180deg, #ffffff 0%, ${accent.wash} 100%)`;

  return (
    <button
      type="button"
      onClick={() => onFocus(person.id)}
      style={{
        width: "100%",
        height: "100%",
        // Hidden persons render further desaturated so they're
        // visually distinct from a merely dimmed (out-of-lineage) card.
        opacity: dimmed ? 0.25 : hidden ? 0.55 : 1,
        transition: "opacity 120ms ease",
        boxShadow: focused
          ? SHADOW_FOCUSED
          : inLineage
            ? SHADOW_LINEAGE
            : SHADOW_DEFAULT,
        background: cardBg,
      }}
      className={[
        "relative flex flex-row items-center gap-2.5 overflow-hidden rounded-lg pl-[14px] pr-3 text-left subpixel-antialiased",
        "border border-stone-200/80",
        hidden ? "border-dashed" : "",
      ].join(" ")}
    >
      {/* Gender accent — full-height gradient bar at the leading edge.
          Reads from across the canvas, anchors the card visually, and
          gives gender an unambiguous primary cue. 3px wide so it holds
          its presence at small zoom but doesn't dominate. */}
      <span
        aria-hidden="true"
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          bottom: 0,
          width: 3,
          background: accent.bar,
        }}
      />

      {/* A find worth reviewing — amber to read as "new", not "wrong"
          the way a red badge would. A count, never a name: the card is
          reachable from a shared canvas view, and what Vondsten found is
          not. */}
      {hintCount && hintCount > 0 ? (
        <span
          role="status"
          aria-label={hintCountLabel}
          title={hintCountLabel}
          className="absolute right-1.5 top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-amber-500 px-1 text-[9px] font-bold leading-none text-white shadow-sm"
        >
          {hintCount > 9 ? "9+" : hintCount}
        </span>
      ) : null}

      <div
        className="relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full"
        style={{ background: accent.avatarBg, boxShadow: AVATAR_RING }}
      >
        {avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={avatarUrl}
            alt=""
            className="h-full w-full object-cover"
            onError={() => setBrokenPath(person.avatarPath)}
          />
        ) : (
          <span
            className="text-sm font-semibold tracking-tight"
            style={{ color: accent.initial }}
          >
            {initial}
          </span>
        )}
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex w-full items-center gap-1.5">
          <span className="truncate text-[13px] font-semibold leading-tight tracking-tight text-stone-900">
            {person.name || "(unnamed)"}
          </span>
          {hidden ? (
            <span className="shrink-0 rounded-sm bg-stone-200/70 px-1 py-px text-[9px] font-semibold uppercase tracking-[0.06em] text-stone-600">
              hidden
            </span>
          ) : null}
        </div>
        <div className="flex w-full items-center gap-1.5 text-[11px] leading-tight text-stone-500">
          {dateLine ? (
            <>
              <span
                aria-hidden="true"
                style={{
                  width: 4,
                  height: 4,
                  borderRadius: 999,
                  background: accent.dot,
                  opacity: 0.85,
                }}
              />
              <span className="truncate tabular-nums">{dateLine}</span>
            </>
          ) : (
            <span className="text-stone-400">&mdash;</span>
          )}
        </div>
      </div>
    </button>
  );
}

export const PersonCard = memo(PersonCardImpl);
