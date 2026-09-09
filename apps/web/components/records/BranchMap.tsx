"use client";
import type {
  BranchProposal,
  BranchSelections,
} from "@/lib/records/branches/contracts";
/** Small, keyboard-accessible preview; source review remains the authoritative interaction. */
export function BranchMap({
  proposal: p,
  selections: s,
  nl,
}: {
  proposal: BranchProposal;
  selections: BranchSelections;
  nl: boolean;
}) {
  const depth = new Map<string, number>();
  p.identities
    .filter((i) => i.candidates.some((c) => c.personId === p.anchorId))
    .forEach((i) => depth.set(i.id, 0));
  for (let pass = 0; pass < 3; pass++)
    for (const r of p.relations) {
      const one = depth.get(r.person1Ref),
        two = depth.get(r.person2Ref);
      if (one !== undefined && two === undefined)
        depth.set(
          r.person2Ref,
          r.kind === "parent_child" ? Math.min(2, one + 1) : one,
        );
      else if (two !== undefined && one === undefined)
        depth.set(
          r.person1Ref,
          r.kind === "parent_child" ? Math.max(0, two - 1) : two,
        );
    }
  const levels = [2, 1, 0]
    .map((d) => p.identities.filter((i) => (depth.get(i.id) ?? 0) === d))
    .filter((items) => items.length > 0);
  const width = Math.max(320, ...levels.map((items) => items.length * 190));
  const positions = new Map(
    levels.flatMap((items, row) =>
      items.map(
        (i, col) =>
          [
            i.id,
            { x: ((col + 0.5) * width) / items.length, y: 35 + row * 115 },
          ] as const,
      ),
    ),
  );
  return (
    <div
      className="my-4 overflow-x-auto rounded-xl border border-neutral-200 bg-neutral-50"
      aria-label={
        nl
          ? "Voorbeeld van de voorgestelde tak"
          : "Preview of the proposed branch"
      }
    >
      <svg
        viewBox={`0 0 ${width} ${Math.max(1, levels.length) * 115 + 5}`}
        className="w-full"
        style={{
          minWidth: width > 400 ? width : undefined,
          height: Math.max(1, levels.length) * 100 + 15,
        }}
        role="group"
        aria-label={
          nl
            ? "Voorgestelde relaties; selecteer een persoon om de bronnen te beoordelen."
            : "Proposed relationships; select a person to review evidence."
        }
      >
        {p.relations.map((r) => {
          const a = positions.get(r.person1Ref),
            b = positions.get(r.person2Ref);
          if (!a || !b) return null;
          return (
            <line
              key={r.id}
              x1={a.x}
              y1={a.y + 30}
              x2={b.x}
              y2={b.y + 30}
              stroke={s.relations.includes(r.id) ? "#047857" : "#a3a3a3"}
              strokeWidth="2"
              strokeDasharray={s.relations.includes(r.id) ? undefined : "5 4"}
            />
          );
        })}
        {p.identities.map((i) => {
          const pos = positions.get(i.id)!,
            c = s.identities[i.id];
          const disputed = i.conflicts.length > 0 || i.alternatives.length > 0;
          const label = disputed
            ? nl
              ? "Controle nodig"
              : "Needs review"
            : c?.decision === "match"
              ? nl
                ? "Bestaand"
                : "Existing"
              : c?.decision === "create"
                ? nl
                  ? "Nieuw"
                  : "New"
                : nl
                  ? "Voorgesteld"
                  : "Proposed";
          return (
            <a
              key={i.id}
              href={`#branch-person-${i.id}`}
              aria-label={`${i.name}: ${label}`}
            >
              <title>
                {i.name}: {label}
              </title>
              <rect
                x={pos.x - 87}
                y={pos.y}
                width="174"
                height="63"
                rx="10"
                fill={
                  disputed
                    ? "#fffbeb"
                    : c?.decision === "match"
                      ? "#ecfdf5"
                      : "white"
                }
                stroke={disputed ? "#d97706" : "#a3a3a3"}
              />
              <text
                x={pos.x}
                y={pos.y + 24}
                textAnchor="middle"
                fontSize="13"
                fill="#171717"
              >
                {i.name.length > 24 ? i.name.slice(0, 23) + "…" : i.name}
              </text>
              <text
                x={pos.x}
                y={pos.y + 45}
                textAnchor="middle"
                fontSize="11"
                fill={disputed ? "#92400e" : "#525252"}
              >
                {label}
              </text>
            </a>
          );
        })}
      </svg>
    </div>
  );
}
