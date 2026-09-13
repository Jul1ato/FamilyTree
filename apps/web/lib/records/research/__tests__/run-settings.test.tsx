// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import {
  ResearchRunSettings,
  ResearchCostStatus,
} from "@/components/records/ResearchRunSettings";
import { buildResearchScope } from "../scope";
import type { TreePerson } from "@/lib/tree/types";
afterEach(cleanup);
const scope = buildResearchScope(
  {
    id: "a",
    name: "Antoni",
    birth: "1927",
    death: "2007",
    notes: "Cmentarz Komunalny Kołobrzeg",
    birthPlace: null,
    deathPlace: null,
  } as TreePerson,
  "Find birth",
  ["openarch"],
);
describe("research run UI", () => {
  it("sends a custom maximum and explicit scope; renders manual Polish sources", () => {
    const run = vi.fn();
    render(
      <ResearchRunSettings
        scope={scope}
        locale="en"
        busy={false}
        continuing={false}
        onRun={run}
      />,
    );
    fireEvent.change(screen.getByLabelText("Maximum cost for this run (USD)"), {
      target: { value: "1.25" },
    });
    fireEvent.change(screen.getByLabelText(/Country override/), {
      target: { value: "PL" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Research with AI" }));
    expect(run).toHaveBeenCalledWith(
      "standard",
      125,
      expect.objectContaining({ country: "PL" }),
    );
    expect(screen.getByText(/Manual search only/)).toBeTruthy();
  });
  it("does not accept invalid amounts or clicks while busy", () => {
    const run = vi.fn();
    const view = render(
      <ResearchRunSettings
        scope={scope}
        locale="en"
        busy={false}
        continuing={false}
        onRun={run}
      />,
    );
    fireEvent.change(screen.getByLabelText("Maximum cost for this run (USD)"), {
      target: { value: "10.01" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Research with AI" }));
    expect(run).not.toHaveBeenCalled();
    view.rerender(
      <ResearchRunSettings
        scope={scope}
        locale="en"
        busy={true}
        continuing={false}
        onRun={run}
      />,
    );
    expect(
      (
        screen.getByRole("button", {
          name: "Research with AI",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });
  it("continuation explicitly labels its additional budget", () => {
    render(
      <ResearchRunSettings
        scope={scope}
        locale="en"
        busy={false}
        continuing
        onRun={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("button", {
        name: "Continue with this additional maximum",
      }),
    ).toBeTruthy();
  });
  it("displays 5c confirmed usage rather than 41c reservation, and keeps a terminal status", () => {
    render(
      <ResearchCostStatus
        locale="en"
        job={{
          status: "partial",
          accounting_version: 2,
          reserved_cents: 41,
          cost_nanos: 50000000,
          pending_nanos: 0,
          budget_cents: 50,
          providerUsage: [{ provider: "openai", cost_nanos: 50000000 }],
        }}
      />,
    );
    expect(screen.getByText(/Estimated usage: \$0.05/)).toBeTruthy();
    expect(screen.queryByText(/\$0.41/)).toBeNull();
    expect(
      screen.getByText("Research stopped with partial results"),
    ).toBeTruthy();
  });
  it("labels old records as historical reservations", () => {
    render(
      <ResearchCostStatus
        locale="en"
        job={{ status: "complete", reserved_cents: 41 }}
      />,
    );
    expect(screen.getByText(/Historical reserved budget.*\$0.41/)).toBeTruthy();
  });
});

it("updates displayed archive coverage when the country override changes", () => {
  const dutch = {
    ...scope,
    countries: ["NL"],
    automated: ["openarch"],
    availableProviders: ["openarch"],
  };
  render(
    <ResearchRunSettings
      scope={dutch}
      locale="en"
      busy={false}
      continuing={false}
      onRun={vi.fn()}
    />,
  );
  expect(
    screen.getByText(/Available automated sources: openarch/),
  ).toBeTruthy();
  fireEvent.change(screen.getByLabelText(/Country override/), {
    target: { value: "PL" },
  });
  expect(
    screen.getByText(/Available automated sources: None for this scope/),
  ).toBeTruthy();
});
