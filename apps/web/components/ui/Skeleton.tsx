// Shimmer skeleton block. The `.ft-skeleton` class in globals.css
// paints a neutral-200 base with a white-tinted gradient that sweeps
// left-to-right every 1.6s — much calmer than Tailwind's animate-pulse
// blink and reads as "content loading" without demanding attention.
//
// Pass className overrides for rounding, shape, or layout alignment.

interface Props {
  className?: string;
  style?: React.CSSProperties;
}

export function Skeleton({ className = "", style }: Props) {
  return (
    <div
      className={`ft-skeleton rounded ${className}`}
      style={style}
      aria-hidden
    />
  );
}
