"use client";

import { useT } from "@/lib/i18n/context";

export type PreviewPerson = {
  firstName: string;
  surname: string;
  birthDateRaw?: string;
} | null;

export type ActiveSlot =
  | "root"
  | "father"
  | "mother"
  | "paternalGrandfather"
  | "paternalGrandmother"
  | "maternalGrandfather"
  | "maternalGrandmother"
  | null;

/**
 * A presentational 3-column mini-pedigree: root, then parents, then
 * grandparents, with the same person shown live while their form is
 * being filled in. Alignment comes entirely from a shared CSS Grid
 * (every card and every connector line up on the same row tracks) —
 * there is no measured/JS layout math here to get subtly wrong.
 */
export function PedigreePreview({
  root,
  father,
  mother,
  paternalGrandfather,
  paternalGrandmother,
  maternalGrandfather,
  maternalGrandmother,
  activeSlot = null,
}: {
  root: PreviewPerson;
  father: PreviewPerson;
  mother: PreviewPerson;
  paternalGrandfather: PreviewPerson;
  paternalGrandmother: PreviewPerson;
  maternalGrandfather: PreviewPerson;
  maternalGrandmother: PreviewPerson;
  activeSlot?: ActiveSlot;
}) {
  const t = useT();

  return (
    <div className="rounded border border-neutral-200 bg-neutral-50 p-4">
      <h3 className="mb-3 text-xs font-medium uppercase tracking-wide text-neutral-500">
        {t("wizardPreviewTitle")}
      </h3>
      <div
        // minmax(0,1fr) card columns capped by max-w: at ≥27rem the
        // tracks resolve to the same 8rem cards as the old fixed grid;
        // on a phone they compress instead of overflowing the wizard —
        // this is the onboarding screen, the first thing a new user
        // sees.
        className="grid max-w-[27rem] items-stretch gap-x-1"
        style={{
          gridTemplateColumns:
            "minmax(0,1fr) 1.5rem minmax(0,1fr) 1.5rem minmax(0,1fr)",
          gridTemplateRows: "repeat(4, minmax(3.25rem, auto))",
        }}
      >
        <div style={{ gridColumn: 1, gridRow: "1 / -1" }} className="flex items-center">
          <SlotCard person={root} active={activeSlot === "root"} />
        </div>
        <div style={{ gridColumn: 2, gridRow: "1 / -1" }}>
          <Bracket />
        </div>

        <div style={{ gridColumn: 3, gridRow: "1 / 3" }} className="flex items-center">
          <SlotCard person={father} active={activeSlot === "father"} />
        </div>
        <div style={{ gridColumn: 3, gridRow: "3 / 5" }} className="flex items-center">
          <SlotCard person={mother} active={activeSlot === "mother"} />
        </div>

        <div style={{ gridColumn: 4, gridRow: "1 / 3" }}>
          <Bracket />
        </div>
        <div style={{ gridColumn: 4, gridRow: "3 / 5" }}>
          <Bracket />
        </div>

        <div style={{ gridColumn: 5, gridRow: 1 }} className="flex items-center">
          <SlotCard person={paternalGrandfather} active={activeSlot === "paternalGrandfather"} />
        </div>
        <div style={{ gridColumn: 5, gridRow: 2 }} className="flex items-center">
          <SlotCard person={paternalGrandmother} active={activeSlot === "paternalGrandmother"} />
        </div>
        <div style={{ gridColumn: 5, gridRow: 3 }} className="flex items-center">
          <SlotCard person={maternalGrandfather} active={activeSlot === "maternalGrandfather"} />
        </div>
        <div style={{ gridColumn: 5, gridRow: 4 }} className="flex items-center">
          <SlotCard person={maternalGrandmother} active={activeSlot === "maternalGrandmother"} />
        </div>
      </div>
    </div>
  );
}

/** One elbow connecting one node (on the left) to two (on the right).
 *  Every percentage is relative to this cell's own height, so the same
 *  markup works whether it is connecting the root to its two parents or
 *  a parent to its two parents — the grid already sized the cell to
 *  match the cards it sits beside. */
function Bracket() {
  return (
    <div className="relative h-full w-6" aria-hidden>
      <span className="absolute left-1/2 top-1/4 h-1/2 w-px -translate-x-1/2 bg-neutral-300" />
      <span className="absolute left-0 top-1/2 h-px w-1/2 -translate-y-1/2 bg-neutral-300" />
      <span className="absolute left-1/2 top-1/4 h-px w-1/2 -translate-y-1/2 bg-neutral-300" />
      <span className="absolute left-1/2 top-3/4 h-px w-1/2 -translate-y-1/2 bg-neutral-300" />
    </div>
  );
}

function SlotCard({ person, active }: { person: PreviewPerson; active: boolean }) {
  const t = useT();
  if (!person) {
    return (
      <div
        className={`flex h-14 w-full min-w-0 items-center justify-center rounded-md border border-dashed px-2 text-center text-[11px] text-neutral-400 ${
          active ? "border-amber-400 ring-2 ring-amber-200" : "border-neutral-300"
        }`}
      >
        {t("wizardPreviewEmptySlot")}
      </div>
    );
  }
  const name = [person.firstName, person.surname].filter(Boolean).join(" ").trim() || t("unnamed");
  const year = person.birthDateRaw ? person.birthDateRaw.slice(0, 4) : "";
  return (
    <div
      className={`ft-fade-in flex h-14 w-full min-w-0 flex-col items-center justify-center rounded-md border bg-white px-2 text-center shadow-sm ${
        active ? "border-amber-400 ring-2 ring-amber-200" : "border-neutral-200"
      }`}
    >
      <span className="w-full truncate text-xs font-medium text-neutral-900">{name}</span>
      {year ? <span className="text-[11px] text-neutral-500">{year}</span> : null}
    </div>
  );
}
