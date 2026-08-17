// Shared styling for the tree toolbar's right-hand action cluster
// (Share, Print / PDF, Ask AI). They used to be three identical outline
// pills, which gave the eye nothing to anchor on — everything looked
// equally important, so you had to read all three every time.
//
// Now there is one filled primary and the rest are quiet: colour arrives
// on hover instead of sitting there permanently. The Share trigger lives
// in ShareDialog.tsx and the other two in FamilyTreeViewerV6.tsx, so the
// classes live here rather than being copy-pasted into both and drifting.

const FOCUS_RING =
  "focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400 focus-visible:ring-offset-1";

/** Supporting actions — no border, tinted only on hover. */
export const TOOLBAR_GHOST_ACTION =
  `inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[13px] text-neutral-600 transition-colors hover:bg-neutral-100 hover:text-neutral-900 ${FOCUS_RING}`;

/**
 * The one filled action in the cluster. Also used by Print / PDF on the
 * public share page, where Share and Ask AI are both absent — the only
 * thing a visitor can do there should not be the quietest button on the
 * screen.
 */
export const TOOLBAR_PRIMARY_ACTION =
  `inline-flex items-center gap-1.5 rounded-md bg-neutral-900 px-2.5 py-1 text-[13px] font-medium text-white transition-colors hover:bg-neutral-800 ${FOCUS_RING}`;

/** Ring that marks the primary button as currently toggled on. */
export const TOOLBAR_PRIMARY_ACTIVE = "ring-2 ring-neutral-300 ring-offset-1";

/** Icon sizing shared by every action in the cluster. */
export const TOOLBAR_ACTION_ICON = "h-3.5 w-3.5 shrink-0";
