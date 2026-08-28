// @vitest-environment jsdom
//
// The three headline numbers are read straight off a buildGrid() result
// rather than a second query — this pins that the row shows exactly
// those three fields, and that it renders a dash rather than "0" or a
// blank while the grid is still loading (grid === null).

import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { buildGrid } from "@/lib/members/activity";

vi.mock("@/lib/i18n/context", () => ({
  useT: () => (key: string) => key,
}));

afterEach(() => cleanup());

const NOW = new Date("2026-08-28T12:00:00Z");

describe("MemberStatsRow", () => {
  it("shows total, active days, and busiest day from the built grid", async () => {
    const { MemberStatsRow } = await import("@/components/members/MemberStatsRow");
    const grid = buildGrid(
      [
        { day: "2026-08-20", count: 3 },
        { day: "2026-08-21", count: 5 },
      ],
      "2026-08-01T00:00:00Z",
      null,
      NOW
    );
    render(<MemberStatsRow grid={grid} />);
    expect(screen.getByText("8")).toBeTruthy(); // total
    expect(screen.getByText("2")).toBeTruthy(); // activeDays
    expect(screen.getByText("5")).toBeTruthy(); // busiest
  });

  it("renders a dash for each tile while the grid is still loading", async () => {
    const { MemberStatsRow } = await import("@/components/members/MemberStatsRow");
    render(<MemberStatsRow grid={null} />);
    expect(screen.getAllByText("–")).toHaveLength(3);
  });
});
