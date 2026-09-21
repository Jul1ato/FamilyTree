"use client";

import type { ComponentProps } from "react";
import { IntentLink } from "@/components/nav/IntentLink";

/** Query-only browsing already has an authorized, scoped client data loader. */
export function navigateSourceQuery(href: string): boolean {
  const next = new URL(href, window.location.href);
  if (next.origin !== window.location.origin || next.pathname !== window.location.pathname || next.href === window.location.href) return false;
  // Next synchronizes native history changes with useSearchParams, including
  // Back/Forward, without fetching an unchanged server page shell.
  window.history.pushState(null, "", next.href);
  return true;
}

export function SourceQueryLink(props: ComponentProps<typeof IntentLink>) {
  return <IntentLink {...props} onClick={event => {
    props.onClick?.(event);
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.currentTarget.hasAttribute("download") || (props.target && props.target !== "_self") || typeof props.href !== "string") return;
    const next = new URL(props.href, window.location.href);
    if (next.origin === window.location.origin && next.pathname === window.location.pathname && next.href !== window.location.href) {
      event.preventDefault();
      navigateSourceQuery(props.href);
    }
  }}/>;
}
