import { SLOT } from "@/lib/tree/pedigree-v3";
import type { PrintModelOk } from "@/lib/tree/print-model";
import type { PrintPlan } from "@/lib/tree/print-page";

// How the sheets go together, drawn twice: full-size on the cover, with
// every card as a smudge and every sheet numbered, so a reader can lay
// the pages out on a table in the right order before they staple
// anything; and a thumbnail-sized "you are here" grid in each sheet's
// own running header, so a single loose page still says which one it is.
//
// Grey cells are the ones the grid produced with no card inside — dropped
// from printing rather than sent out as a blank sheet, and shown here so
// that isn't mistaken for a missing page.

function sheetAtCell(plan: PrintPlan): Map<number, number> {
  const cols = plan.xCuts.length - 1;
  const map = new Map<number, number>();
  for (const s of plan.sheets) map.set(s.row * cols + s.col, s.index);
  return map;
}

export function SheetMap({
  model,
  plan,
  detail,
  width,
  highlightIndex,
}: {
  model: PrintModelOk;
  plan: PrintPlan;
  detail: "full" | "grid";
  /** Target width in px — ignored for "grid", which is sized by cell
   *  count instead so it never outgrows the header band it sits in. */
  width?: number;
  highlightIndex?: number;
}) {
  const cols = plan.xCuts.length - 1;
  const rows = plan.yCuts.length - 1;
  const sheetAt = sheetAtCell(plan);

  if (detail === "grid") {
    const cell = 5;
    const gap = 1;
    const w = cols * cell + (cols - 1) * gap;
    const h = rows * cell + (rows - 1) * gap;
    return (
      <svg
        className="print-map print-map-grid"
        width={w}
        height={h}
        aria-hidden="true"
      >
        {Array.from({ length: rows }, (_, row) =>
          Array.from({ length: cols }, (_, col) => {
            const idx = sheetAt.get(row * cols + col);
            const occupied = idx !== undefined;
            const isCurrent = idx === highlightIndex;
            return (
              <rect
                key={`${row}-${col}`}
                x={col * (cell + gap)}
                y={row * (cell + gap)}
                width={cell}
                height={cell}
                fill={isCurrent ? "#44403c" : occupied ? "#d6d1ca" : "#f0eeea"}
              />
            );
          })
        )}
      </svg>
    );
  }

  const boxWidth = width ?? 400;
  const scale = boxWidth / model.width;
  const boxHeight = model.height * scale;

  return (
    <svg
      className="print-map print-map-full"
      width={boxWidth}
      height={boxHeight}
      viewBox={`0 0 ${boxWidth} ${boxHeight}`}
      aria-hidden="true"
    >
      {model.cards.map((c) => (
        <rect
          key={c.id}
          x={c.left * scale}
          y={c.top * scale}
          width={Math.max(1, SLOT.CARD_W * scale)}
          height={Math.max(1, SLOT.CARD_H * scale)}
          fill="#d6d1ca"
        />
      ))}
      {Array.from({ length: rows }, (_, row) =>
        Array.from({ length: cols }, (_, col) => {
          const key = row * cols + col;
          const idx = sheetAt.get(key);
          const occupied = idx !== undefined;
          const x = plan.xCuts[col] * scale;
          const y = plan.yCuts[row] * scale;
          const w = (plan.xCuts[col + 1] - plan.xCuts[col]) * scale;
          const h = (plan.yCuts[row + 1] - plan.yCuts[row]) * scale;
          return (
            <g key={key}>
              <rect
                x={x}
                y={y}
                width={w}
                height={h}
                fill={occupied ? "none" : "#f0eeea"}
                stroke="#a8a29e"
                strokeWidth={0.75}
              />
              {occupied ? (
                <text
                  x={x + w / 2}
                  y={y + h / 2}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  fontSize={Math.max(7, Math.min(w, h) * 0.28)}
                  fontFamily="ui-serif, Georgia, serif"
                  fill="#57534e"
                >
                  {(idx as number) + 1}
                </text>
              ) : null}
            </g>
          );
        })
      )}
    </svg>
  );
}
