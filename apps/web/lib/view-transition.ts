// Tiny helper around the native View Transitions API. Chrome 111+,
// Safari 18+, Firefox 136+ support it; other browsers fall through to a
// plain state update (no transition, no regression).
//
// We intentionally don't wrap the tree viewer's focus-change in this —
// layout recomputes run asynchronously in a Web Worker, so by the time
// the new DOM is ready the View Transitions snapshot window has already
// closed. Drawer open/close is a synchronous React commit and animates
// cleanly.
type DocWithVT = Document & {
  startViewTransition: (cb: () => void) => { finished: Promise<void> };
};

export function startViewTransition(callback: () => void): void {
  if (typeof document === "undefined") {
    callback();
    return;
  }
  const d = document as DocWithVT;
  if (typeof d.startViewTransition !== "function") {
    callback();
    return;
  }
  d.startViewTransition(callback);
}
