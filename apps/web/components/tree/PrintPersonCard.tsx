import { SLOT } from "@/lib/tree/pedigree-v3";
import type { PrintCard } from "@/lib/tree/print-model";
import { printCardColors, type PrintStyle } from "@/lib/tree/print-options";

/** Shared by the style samples and the printable document. */
export function PrintPersonCard({ card, style, root, scale = 1, left = card.left, top = card.top }: {
  card: PrintCard;
  style?: PrintStyle;
  root: boolean;
  scale?: number;
  left?: number;
  top?: number;
}) {
  const colors = printCardColors(style, card.gender, root);
  return (
    <div
      className={`print-card${root ? " is-root" : ""}`}
      style={{
        backgroundColor: colors.background,
        borderColor: colors.border,
        borderLeftColor: colors.accent,
        left: left * scale,
        top: top * scale,
        width: SLOT.CARD_W * scale,
        height: SLOT.CARD_H * scale,
      }}
    >
      <div className="print-name">{card.name}</div>
      {card.dates ? <div className="print-years">{card.dates}</div> : null}
    </div>
  );
}
