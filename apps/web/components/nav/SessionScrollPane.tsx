"use client";
import { useLayoutEffect, useMemo, useRef } from "react";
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
    return () => { resize.disconnect(); mutation.disconnect(); };
  }, [memory]);
  const userScroll = () => { restoring.current = false; };
  return <div ref={pane} data-session-scroll-pane
    className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain print:overflow-visible"
    onWheel={userScroll} onTouchStart={userScroll} onPointerDown={userScroll}
    onKeyDown={event => { if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(event.key)) userScroll(); }}
    onScroll={event => { if (!restoring.current) memory.write(event.currentTarget.scrollTop); }}>
    {children}
  </div>;
}
