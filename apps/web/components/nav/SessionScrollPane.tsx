"use client";
import { Fragment, useLayoutEffect, useMemo, useRef } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { sessionViewSlot, useQueryScope } from "@/lib/query/provider";

/** The app scrolls this pane, so browser window-scroll restoration is insufficient. */
export function SessionScrollPane({ children }: { children: React.ReactNode }) {
  const scope = useQueryScope();
  const pathname = usePathname();
  const search = useSearchParams()?.toString() ?? "";
  const memory = useMemo(() => sessionViewSlot<number>(scope, `scroll:${pathname}?${search}`), [scope, pathname, search]);
  const pane = useRef<HTMLDivElement>(null);
  const restoring = useRef(false);
  useLayoutEffect(() => {
    const node = pane.current;
    if (!node) return;
    const top = memory.read() ?? 0;
    restoring.current = true;
    const restore = () => {
      if (!restoring.current) return;
      node.scrollTop = top;
      if (Math.abs(node.scrollTop - top) < 1) restoring.current = false;
    };
    // A cached page can grow when its primary data arrives. Wait for that
    // height instead of saving the browser's temporarily clamped position.
    const resize = new ResizeObserver(restore);
    const observeChildren = () => {
      resize.disconnect();
      for (const child of node.children) resize.observe(child);
      restore();
    };
    const mutation = new MutationObserver(observeChildren);
    mutation.observe(node, { childList: true });
    observeChildren();
    // Focus/scrollIntoView can move the pane immediately before navigation,
    // while the browser's scroll event is still queued. Capture that position
    // before Next replaces the outgoing content and clamps its scroll to zero.
    const remember = () => { if (!restoring.current) memory.write(node.scrollTop); };
    const beforeLink = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (link instanceof HTMLAnchorElement && link.target !== "_blank" && link.origin === window.location.origin) remember();
    };
    window.addEventListener("popstate", remember, true);
    window.addEventListener("pagehide", remember);
    document.addEventListener("click", beforeLink, true);
    document.addEventListener("submit", remember, true);
    return () => {
      resize.disconnect(); mutation.disconnect();
      window.removeEventListener("popstate", remember, true);
      window.removeEventListener("pagehide", remember);
      document.removeEventListener("click", beforeLink, true);
      document.removeEventListener("submit", remember, true);
    };
  }, [memory]);
  // Input events also snapshot focus-induced scrolling before its queued scroll event.
  const userScroll = () => { restoring.current = false; };
  return <div ref={pane} data-session-scroll-pane
    className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain print:overflow-visible"
    onWheel={userScroll} onTouchStart={userScroll} onPointerDown={userScroll}
    onKeyDown={event => { if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(event.key)) userScroll(); }}
    onInputCapture={event => { if (!restoring.current) memory.write(event.currentTarget.scrollTop); }}
    onScroll={event => { if (!restoring.current) memory.write(event.currentTarget.scrollTop); }}>
    {/* Keep streamed children in their own reconciliation boundary. If a
        child suspends while this host div hydrates, replaying the div can
        claim its DOM node twice. A keyed fragment retains the server markup
        without adding a wrapper or remounting content on navigation. */}
    <Fragment key="page-content">{children}</Fragment>
  </div>;
}
