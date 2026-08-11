// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, cleanup } from "@testing-library/react";

vi.mock("@/lib/i18n/context", () => ({
  useT: () => (key: string) => key,
}));

afterEach(() => cleanup());

async function renderPreview(overrides: Record<string, unknown> = {}) {
  const { PedigreePreview } = await import("@/app/t/[treeId]/start/PedigreePreview");
  return render(
    <PedigreePreview
      root={null}
      father={null}
      mother={null}
      paternalGrandfather={null}
      paternalGrandmother={null}
      maternalGrandfather={null}
      maternalGrandmother={null}
      {...overrides}
    />
  );
}

describe("PedigreePreview", () => {
  it("shows the empty-slot placeholder for every unfilled person", async () => {
    const { container } = await renderPreview();
    const placeholders = container.querySelectorAll(".border-dashed");
    // root + father + mother + 4 grandparents = 7 empty slots.
    expect(placeholders.length).toBe(7);
  });

  it("renders a committed person's name and birth year", async () => {
    const { getByText } = await renderPreview({
      root: { firstName: "Julian", surname: "de Groot", birthDateRaw: "2009-03-01" },
    });
    expect(getByText("Julian de Groot")).toBeTruthy();
    expect(getByText("2009")).toBeTruthy();
  });

  it("falls back to 'unnamed' when a committed slot has no name at all", async () => {
    const { getByText } = await renderPreview({
      root: { firstName: "", surname: "", birthDateRaw: "" },
    });
    expect(getByText("unnamed")).toBeTruthy();
  });

  it("puts an amber ring on the active slot", async () => {
    const { container } = await renderPreview({ activeSlot: "father" });
    expect(container.querySelectorAll(".ring-amber-200").length).toBe(1);
  });

  it("does not ring any slot when nothing is active", async () => {
    const { container } = await renderPreview();
    expect(container.querySelectorAll(".ring-amber-200").length).toBe(0);
  });
});
