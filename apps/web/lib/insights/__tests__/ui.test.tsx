// @vitest-environment jsdom
import { afterEach, describe, it, expect, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import InsightsLoading from "@/app/t/[treeId]/insights/loading";
import InsightsError from "@/app/t/[treeId]/insights/error";
import { MetricCard, InsightsPage } from "@/components/insights/InsightsPage";
import { LocaleProvider } from "@/lib/i18n/context";
import { computeSnapshot } from "../engine";
import { publicMetric, querySchema } from "../types";
import type { TreePerson } from "@/lib/tree/types";
const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
const query = querySchema.parse({});
const snapshot = computeSnapshot(
  {
    persons: [
      {
        id: "a",
        name: "Jan",
        firstName: "Jan",
        surname: "de Groot",
        gender: "M",
        alive: null,
        birth: "1900",
        death: "1980",
      } as TreePerson,
    ],
    relations: [],
  },
  [],
  query,
  "2026-01-01",
);
const metric = publicMetric(snapshot.primary.metrics[0]);
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
describe("charts", () => {
  it("has accessible data tables, explicit coverage and evidence actions", () => {
    const evidence = vi.fn(),
      ask = vi.fn();
    render(
      <MetricCard
        metric={metric}
        nl={false}
        onEvidence={evidence}
        onAsk={ask}
      />,
    );
    expect(screen.getByText("1/1 usable", { exact: false })).toBeTruthy();
    expect(screen.getByRole("table")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "View people" }));
    expect(evidence).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Ask about this" }));
    expect(ask).toHaveBeenCalled();
  });
  it("localizes labels and separates comparison evidence", () => {
    const evidence = vi.fn();
    render(
      <MetricCard
        metric={metric}
        comparison={metric}
        nl
        onEvidence={evidence}
        onAsk={() => {}}
      />,
    );
    expect(
      screen.getByRole("heading", { name: "Geregistreerd geslacht" }),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Man, B: 1. Bekijk personen" }),
    );
    expect(evidence).toHaveBeenCalledWith("M", true);
  });
});
describe("Insights page", () => {
  const initial = {
    primary: {
      people: 1,
      placeholders: 0,
      metrics: snapshot.primary.metrics.map(publicMetric),
    },
    comparison: undefined,
    overlap: 0,
    asOf: "2026-01-01",
  };
  it("renders all topic navigation and charts before AI resolves", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise(() => {})),
    );
    render(
      <LocaleProvider initialLocale="en">
        <InsightsPage
          treeId="tree"
          initial={initial}
          initialQuery={query}
          people={[]}
        />
      </LocaleProvider>,
    );
    expect(
      screen.getByRole("heading", { name: "Family Insights" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Divorces & separations" }),
    ).toBeTruthy();
    expect(screen.getByText("Computed statistical summary")).toBeTruthy();
    expect(screen.getAllByText("Recorded gender").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Ages" }));
    expect(push).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Ages" }).getAttribute("aria-current")).toBe("page");
    expect(JSON.parse(new URLSearchParams(window.location.search).get("q")!).topic).toBe("ages");
    expect(fetch).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Apply selection" }));
    const applied = new URL(push.mock.calls[0][0], "https://test");
    expect(JSON.parse(applied.searchParams.get("q")!).topic).toBe("ages");
  });
  it("retains deterministic charts and offers retry when AI fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false }));
    render(
      <LocaleProvider initialLocale="en">
        <InsightsPage
          treeId="tree"
          initial={initial}
          initialQuery={query}
          people={[]}
        />
      </LocaleProvider>,
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Retry AI" })).toBeTruthy(),
    );
    expect(screen.getAllByText("Recorded gender").length).toBeGreaterThan(0);
  });
  it("replaces the computed summary after success and retains selections on retry", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce({ ok: false })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          findings: [{ metricId: "gender", angle: "distribution" }],
        }),
      });
    vi.stubGlobal("fetch", fetch);
    render(
      <LocaleProvider initialLocale="en">
        <InsightsPage
          treeId="tree"
          initial={initial}
          initialQuery={query}
          people={[]}
        />
      </LocaleProvider>,
    );
    fireEvent.click(screen.getByRole("checkbox"));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Retry AI" })).toBeTruthy(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Retry AI" }));
    await waitFor(() =>
      expect(
        screen.getByText(
          "AI-selected findings, backed by verifiable calculations.",
        ),
      ).toBeTruthy(),
    );
    expect(screen.queryByText("Computed statistical summary")).toBeNull();
    expect(screen.getByText("Selection B")).toBeTruthy();
    expect(screen.getAllByText("Recorded gender").length).toBeGreaterThan(0);
    expect(push).not.toHaveBeenCalled();
  });
  it("provides computed highlights for sparse records without preferred metrics", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise(() => {})),
    );
    render(
      <LocaleProvider initialLocale="en">
        <InsightsPage
          treeId="tree"
          initial={{
            ...initial,
            primary: { ...initial.primary, metrics: [metric] },
          }}
          initialQuery={query}
          people={[]}
        />
      </LocaleProvider>,
    );
    expect(screen.getByText("Computed statistical summary")).toBeTruthy();
    expect(
      screen.getByText("A pattern in the recorded family data."),
    ).toBeTruthy();
  });
  it("renders the Dutch experience and comparison controls", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise(() => {})),
    );
    render(
      <LocaleProvider initialLocale="nl">
        <InsightsPage
          treeId="tree"
          initial={initial}
          initialQuery={query}
          people={[]}
        />
      </LocaleProvider>,
    );
    expect(
      screen.getByRole("heading", { name: "Familie-inzichten" }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox"));
    expect(screen.getByText("Selectie B")).toBeTruthy();
  });
});

describe("Insights route states", () => {
  it("announces loading before statistics resolve", () => {
    render(
      <LocaleProvider initialLocale="en">
        <InsightsLoading />
      </LocaleProvider>,
    );
    expect(screen.getByRole("status").textContent).toBe(
      "Loading family statistics…",
    );
    expect(screen.getByRole("main").getAttribute("aria-busy")).toBe("true");
  });
  it("waits for an explicit retry after a failure", () => {
    const reset = vi.fn();
    render(
      <LocaleProvider initialLocale="en">
        <InsightsError error={new Error("private details")} reset={reset} />
      </LocaleProvider>,
    );
    expect(reset).not.toHaveBeenCalled();
    expect(screen.queryByText("private details")).toBeNull();
    expect(screen.getByRole("alert")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry statistics" }));
    expect(reset).toHaveBeenCalledTimes(1);
  });
});
