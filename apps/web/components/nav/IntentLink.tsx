"use client";
import Link from "next/link";
import type { ComponentProps } from "react";

// Intent warms code only. It never speculatively reads family data, and only
// one chunk group is loaded at a time across all header links.
let pending = Promise.resolve();
const warmed = new Set<string>();
export function IntentLink(props: ComponentProps<typeof Link>) {
  const warm = () => {
    const href =
      typeof props.href === "string" ? props.href : (props.href.pathname ?? "");
    const kind = href.includes("/insights")
      ? "insights"
      : href.includes("/photos")
        ? "photos"
        : href.includes("/sources")
          ? "sources"
          : null;
    if (
      !kind ||
      warmed.has(kind) ||
      !document.querySelector('[data-node], [data-perf-ready="true"]')
    )
      return;
    warmed.add(kind);
    pending = pending
      .then(async () => {
        if (kind === "insights")
          await import("@/components/insights/InsightsLoader");
        else if (kind === "photos") await import("@/components/photos/PhotosLoader");
        else await import("@/components/sources/SourcesLoader");
      })
      .catch(() => {
        warmed.delete(kind);
      });
  };
  return (
    <Link
      {...props}
      prefetch={false}
      onPointerEnter={(event) => {
        props.onPointerEnter?.(event);
        warm();
      }}
      onFocus={(event) => {
        props.onFocus?.(event);
        warm();
      }}
    />
  );
}
