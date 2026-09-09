// Consistent sizing and focus treatment for the tree toolbar actions.
const FOCUS_RING =
  "focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400 focus-visible:ring-offset-2";

const ACTION_BASE =
  `inline-flex h-9 min-w-9 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg px-2.5 text-[13px] font-normal ${FOCUS_RING}`;

/** Share and overflow sit together inside a quiet, bordered group. */
export const TOOLBAR_GHOST_ACTION =
  `${ACTION_BASE} text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900`;

/** A faint neutral surface keeps the assistant distinct without a bright accent. */
export const TOOLBAR_AI_ACTION =
  `${ACTION_BASE} border border-transparent bg-neutral-50 text-neutral-600 hover:border-neutral-200 hover:bg-neutral-100 hover:text-neutral-800`;

export const TOOLBAR_AI_ACTIVE =
  "border-neutral-200 bg-neutral-100 text-neutral-800";

export const TOOLBAR_ACTION_ICON = "h-4 w-4 shrink-0";
