import { SLOT } from "@/lib/tree/pedigree-v3";
import { PRINT_PATH_OFFSET, type PrintModelOk } from "@/lib/tree/print-model";
import type { TranslationFn } from "@/lib/i18n/translations";

// The chart as a document: absolutely positioned divs and one <svg>, no
// client JavaScript at all. Rendered by the print page and by the public
// share page, which is why it takes a finished model rather than a tree —
// neither of them should be able to draw a different chart from the other.
//
// Deliberately NOT <PersonCard>: that is a client component built for a
// canvas that pans and zooms, with avatars, hover shadows and a focus
// ring. On paper an avatar is a grey smudge and a shadow is toner. What
// survives here is what survives printing — name, years, and a flat
// stripe for gender.

// Flat fills rather than PersonCard's gradients: gradients are the first
// thing a printer approximates badly, and print-color-adjust only
// promises the browser will try.
const BAR: Record<string, string> = {
  M: "#3f5f88",
  V: "#8e3a52",
};
const BAR_DEFAULT = "#8c8681";

// The printable width of A4 landscape at 10 mm margins, in CSS pixels
// (277 mm at 96 dpi). A chart wider than this is scaled down to fit
// rather than sliced across sheets: a family chart cut down the middle
// is two useless pages, where a smaller one is still a chart. Height is
// left alone — a tall chart continues onto the next sheet, which is how
// people read them anyway.
const FIT_WIDTH = 1040;

// The heading a reader who has never seen this app can act on. Naming
// both halves of the couple is the point: "Descendants of Truus" means
// nothing to her husband's side of the family, who know the branch by
// his surname.
export function branchChartTitle(
  t: TranslationFn,
  model: PrintModelOk,
  mode: string
): string {
  if (mode !== "branch") return t("printTitleFamily", { name: model.rootName });
  return model.partnerName
    ? t("printTitleCouple", {
        name: model.rootName,
        partner: model.partnerName,
      })
    : t("printTitleBranch", { name: model.rootName });
}

export function BranchChartStatic({ model }: { model: PrintModelOk }) {
  const scale = Math.min(1, FIT_WIDTH / model.width);
  const chart = (
    <div
      className="branch-chart"
      style={{
        position: "relative",
        width: model.width,
        height: model.height,
        transform: scale < 1 ? `scale(${scale})` : undefined,
        transformOrigin: "top left",
      }}
    >
      <svg
        width={model.width}
        height={model.height}
        style={{ position: "absolute", left: 0, top: 0 }}
        aria-hidden="true"
      >
        {/* One group, one translate — the paths are in raw layout
            coordinates and moving them any other way would mean rewriting
            every `d` string. */}
        <g transform={`translate(${PRINT_PATH_OFFSET} ${PRINT_PATH_OFFSET})`}>
          {model.paths.family ? (
            <path
              d={model.paths.family}
              fill="none"
              stroke="#8a8580"
              strokeWidth={1.5}
            />
          ) : null}
          {model.paths.dashed ? (
            <path
              d={model.paths.dashed}
              fill="none"
              stroke="#b3aea8"
              strokeWidth={1.2}
              strokeDasharray="5 4"
            />
          ) : null}
          {model.paths.ended ? (
            <path
              d={model.paths.ended}
              fill="none"
              stroke="#b3aea8"
              strokeWidth={1.2}
              strokeDasharray="2 3"
            />
          ) : null}
          {model.paths.endedLabels.map((l, i) => (
            <text
              key={i}
              x={l.x}
              y={l.y - 4}
              textAnchor="middle"
              fontSize={10}
              fill="#8a8580"
            >
              {l.year ?? "×"}
            </text>
          ))}
        </g>
      </svg>

      {model.cards.map((c) => (
        <div
          key={c.id}
          style={{
            position: "absolute",
            left: c.left,
            top: c.top,
            width: SLOT.CARD_W,
            height: SLOT.CARD_H,
            background: "#ffffff",
            border: "1px solid #d6d3d1",
            borderRadius: 6,
            borderLeft: `4px solid ${BAR[c.gender] ?? BAR_DEFAULT}`,
            padding: "8px 10px",
            overflow: "hidden",
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
          }}
        >
          <div
            style={{
              fontSize: 13,
              fontWeight: 600,
              color: "#1c1917",
              lineHeight: 1.25,
              // Two lines of name, then stop. A long double-barrelled
              // surname is common in this data and must not push the
              // years out of the card.
              display: "-webkit-box",
              WebkitLineClamp: 2,
              WebkitBoxOrient: "vertical",
              overflow: "hidden",
            }}
          >
            {c.name}
          </div>
          {c.dates ? (
            <div style={{ fontSize: 11, color: "#78716c", marginTop: 2 }}>
              {c.dates}
            </div>
          ) : null}
        </div>
      ))}
    </div>
  );

  // A scaled element still occupies its unscaled box, so without this
  // wrapper a chart shrunk to a third of its width leaves two thirds of
  // a page of white space under it and prints blank sheets.
  return (
    <div
      style={{
        width: Math.ceil(model.width * scale),
        height: Math.ceil(model.height * scale),
        overflow: "hidden",
      }}
    >
      {chart}
    </div>
  );
}
