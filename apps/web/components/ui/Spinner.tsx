// Three-dot pulse spinner. Calmer than a spinning border ring and
// reads as "working quietly" rather than "spinning hard". Staggered
// animation-delays give it a gentle wave feel.
//
// Size is set via gap + dot dimensions; tone controls dot color so the
// same component works on light, dark, and accent surfaces.

interface Props {
  size?: "xs" | "sm" | "md" | "lg";
  tone?: "amber" | "white" | "neutral" | "red";
  label?: string;
  className?: string;
}

const SIZE_CLS: Record<NonNullable<Props["size"]>, string> = {
  xs: "h-1 w-1",
  sm: "h-1.5 w-1.5",
  md: "h-2 w-2",
  lg: "h-2.5 w-2.5",
};

const GAP_CLS: Record<NonNullable<Props["size"]>, string> = {
  xs: "gap-0.5",
  sm: "gap-1",
  md: "gap-1",
  lg: "gap-1.5",
};

const TONE_CLS: Record<NonNullable<Props["tone"]>, string> = {
  amber: "bg-amber-500",
  white: "bg-white",
  neutral: "bg-neutral-400",
  red: "bg-red-500",
};

export function Spinner({
  size = "md",
  tone = "amber",
  label = "Loading",
  className = "",
}: Props) {
  const dot = `${SIZE_CLS[size]} ${TONE_CLS[tone]} rounded-full ft-dot`;
  return (
    <div
      className={`inline-flex items-center ${GAP_CLS[size]} ${className}`}
      role="status"
      aria-label={label}
    >
      <span className={dot} style={{ animationDelay: "0ms" }} />
      <span className={dot} style={{ animationDelay: "150ms" }} />
      <span className={dot} style={{ animationDelay: "300ms" }} />
    </div>
  );
}
