import { SLOT } from "@/lib/tree/pedigree-v3";
import { PRINT_PATH_OFFSET, type PrintModelOk } from "@/lib/tree/print-model";
import {
  PRINT_FOOTER_H,
  PRINT_HEADER_H,
  PRINT_MARGIN_MM,
  type PrintPlan,
  type PrintSheetPlan,
} from "@/lib/tree/print-page";

// The chart as a document: absolutely positioned divs and one <svg> per
// sheet, no client JavaScript at all. Rendered by the print page and by
// the public share page, which is why it takes a finished model and a
// finished page plan rather than a tree — neither of them should be able
// to draw a different chart from the other.
//
// Deliberately NOT <PersonCard>: that is a client component built for a
// canvas that pans and zooms, with avatars, hover shadows and a focus
// ring. On paper an avatar is a grey smudge and a shadow is toner. What
// survives here is what survives printing — a name, a lifespan, and one
// coloured edge.

export function BranchChartDocument({
  model,
  plan,
  title,
  meta,
  footLeft,
  sheetLabels,
}: {
  model: PrintModelOk;
  plan: PrintPlan;
  title: string;
  /** The small-caps line under the title. */
  meta: string;
  /** Left of the footer rule — the tree this came from. */
  footLeft: string;
  /** Right of it, per sheet: "Sheet 2 of 7", or the attribution alone. */
  sheetLabels: string[];
}) {
  // A fragment, not a wrapper: the page owns the `.print-doc` element so
  // that the toolbar above the paper is part of the same document flow.
  return (
    <>
      {/* The page size is a property of this particular chart, not of the
          stylesheet: a wide family gets landscape, a deep one portrait,
          and "one large sheet" gets a page measured in metres. */}
      <style>{`@page { size: ${pageSize(plan)}; margin: ${PRINT_MARGIN_MM}mm; }`}</style>
      {plan.sheets.map((sheet) => (
        <article
          key={sheet.index}
          className="print-page"
          style={{ width: plan.page.width, height: plan.page.height }}
        >
          <div
            className="print-page-inner"
            style={{ width: plan.page.width, height: plan.page.height }}
          >
            <header className="print-head" style={{ height: PRINT_HEADER_H }}>
              <h1 className="print-title">{title}</h1>
              <p className="print-meta">{meta}</p>
            </header>

            <div
              className="print-canvas"
              style={{
                width: plan.chartArea.width,
                height: plan.chartArea.height,
              }}
            >
              <Window model={model} plan={plan} sheet={sheet} />
            </div>

            <footer className="print-foot" style={{ height: PRINT_FOOTER_H }}>
              <span>{footLeft}</span>
              <span>{sheetLabels[sheet.index] ?? ""}</span>
            </footer>
          </div>
        </article>
      ))}
    </>
  );
}

// One sheet's view of the chart.
//
// The scale is multiplied into every coordinate rather than applied as a
// CSS transform on a parent. It has to be: Chrome decides whether to
// shrink a page to fit by measuring absolutely positioned boxes at their
// LAYOUT size, before any ancestor transform and regardless of the
// `overflow: hidden` clipping them — so a chart scaled by transform
// reports itself as several pages wide, and Chrome quietly scales the
// whole document down to compensate. That is the 77%-of-the-page look
// this replaced. Sizes that are not coordinates (type, padding, borders)
// follow through `--s` in the stylesheet.
//
// Card positions are relative to the window's own origin, so nothing on
// a sheet lays out past the sheet. Because the cuts were snapped to the
// gaps between cards, that is exactly the cards belonging to it.
function Window({
  model,
  plan,
  sheet,
}: {
  model: PrintModelOk;
  plan: PrintPlan;
  sheet: PrintSheetPlan;
}) {
  const { scale } = plan;
  const win = sheet.window;
  const cards = model.cards.filter(
    (c) =>
      c.left + SLOT.CARD_W > win.x &&
      c.left < win.x + win.width &&
      c.top + SLOT.CARD_H > win.y &&
      c.top < win.y + win.height
  );

  return (
    <div
      className="print-canvas-inner"
      style={
        {
          left: sheet.padX,
          top: sheet.padY,
          width: win.width * scale,
          height: win.height * scale,
          "--s": scale,
        } as React.CSSProperties
      }
    >
      <svg
        className="print-edges"
        width={win.width * scale}
        height={win.height * scale}
        aria-hidden="true"
      >
        {/* One group, one transform — the paths are in raw layout
            coordinates, and moving them any other way would mean
            rewriting every `d` string. Translate first, then scale:
            the offset is in chart units. */}
        <g
          transform={`scale(${scale}) translate(${PRINT_PATH_OFFSET - win.x} ${
            PRINT_PATH_OFFSET - win.y
          })`}
        >
          {model.paths.family ? (
            <path
              d={model.paths.family}
              fill="none"
              stroke="#b6b0a9"
              strokeWidth={1.4}
            />
          ) : null}
          {model.paths.dashed ? (
            <path
              d={model.paths.dashed}
              fill="none"
              stroke="#c9c4bd"
              strokeWidth={1.2}
              strokeDasharray="5 4"
            />
          ) : null}
          {model.paths.ended ? (
            <path
              d={model.paths.ended}
              fill="none"
              stroke="#c9c4bd"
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
              fontSize={9.5}
              fill="#a8a29e"
            >
              {l.year ?? "\u00d7"}
            </text>
          ))}
        </g>
      </svg>

      {cards.map((c) => (
        <div
          key={c.id}
          className={`print-card ${genderClass(c.gender)}${
            c.id === model.rootId ? " is-root" : ""
          }`}
          style={{
            left: (c.left - win.x) * scale,
            top: (c.top - win.y) * scale,
            width: SLOT.CARD_W * scale,
            height: SLOT.CARD_H * scale,
          }}
        >
          <div className="print-name">{c.name}</div>
          {c.dates ? <div className="print-years">{c.dates}</div> : null}
        </div>
      ))}
    </div>
  );
}

function genderClass(gender: string): string {
  if (gender === "M") return "g-m";
  if (gender === "V") return "g-v";
  return "g-x";
}

// `A4 landscape` where the paper is A4, and explicit millimetres where
// it is not — Chrome sizes the PDF from this, which is what makes "one
// large sheet" a single continuous page rather than A4 with the chart
// shrunk onto it.
function pageSize(plan: PrintPlan): string {
  if (plan.paper === "a4") return `A4 ${plan.orientation}`;
  return `${plan.pageSizeMm.width}mm ${plan.pageSizeMm.height}mm`;
}
