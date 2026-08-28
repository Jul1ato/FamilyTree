// @vitest-environment jsdom
//
// The shared Dialog shell (components/ui/Dialog.tsx): open/closed
// rendering, Escape and backdrop-pointerdown dismissal, and the
// press-started-inside-the-panel case that must NOT dismiss (selecting
// text in a share link and releasing outside the panel).

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Dialog } from "@/components/ui/Dialog";

afterEach(cleanup);

function renderDialog(onClose = vi.fn(), open = true) {
  render(
    <Dialog open={open} onClose={onClose} labelledBy="t">
      <div id="t">hello</div>
    </Dialog>
  );
  return onClose;
}

describe("Dialog", () => {
  it("renders nothing when closed", () => {
    renderDialog(vi.fn(), false);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("renders a labelled dialog into a body portal when open", () => {
    renderDialog();
    const dialog = screen.getByRole("dialog");
    expect(dialog).toBeTruthy();
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.getAttribute("aria-labelledby")).toBe("t");
    // Portaled out of the render container, straight under body.
    expect(dialog.parentElement?.parentElement).toBe(document.body);
  });

  it("closes on Escape", () => {
    const onClose = renderDialog();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes on a pointerdown that starts on the backdrop", () => {
    const onClose = renderDialog();
    const backdrop = screen.getByRole("dialog").parentElement!;
    fireEvent.pointerDown(backdrop);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("does not close when the press starts inside the panel", () => {
    const onClose = renderDialog();
    fireEvent.pointerDown(screen.getByText("hello"));
    expect(onClose).not.toHaveBeenCalled();
  });

  it("locks body scroll while open and restores it on close", () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <Dialog open onClose={onClose}>
        <div>x</div>
      </Dialog>
    );
    expect(document.body.style.overflow).toBe("hidden");
    rerender(
      <Dialog open={false} onClose={onClose}>
        <div>x</div>
      </Dialog>
    );
    expect(document.body.style.overflow).toBe("");
  });
});
