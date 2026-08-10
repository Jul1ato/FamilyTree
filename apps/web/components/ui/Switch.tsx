"use client";

// A small on/off control for boolean settings — replaces a bare
// checkbox where the setting reads as a toggle ("on"/"off") rather
// than a selection ("checked"/"unchecked"). Label text is left to the
// caller: this renders only the control, so it composes with whatever
// label/hint layout the surrounding form uses.
export function Switch({
  checked,
  onChange,
  disabled = false,
  ariaLabel,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  ariaLabel?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`inline-flex h-5 w-9 shrink-0 items-center overflow-hidden rounded-full p-0.5 shadow-inner ring-1 ring-inset transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-900 focus-visible:ring-offset-2 ${
        checked
          ? "bg-neutral-900 ring-neutral-900"
          : "bg-neutral-200 ring-neutral-200 hover:bg-neutral-300 hover:ring-neutral-300"
      } ${disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"}`}
    >
      <span
        className={`h-4 w-4 shrink-0 rounded-full bg-white shadow ring-1 ring-black/5 transition-transform ${
          checked ? "translate-x-full" : "translate-x-0"
        }`}
      />
    </button>
  );
}
