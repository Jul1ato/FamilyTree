// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";

// The Discoveries step drives the existing enrich route sequentially,
// one deceased wizard person at a time. These pin: the sequence really
// is sequential (not fired all at once, which would blow past
// aiEnrichRateLimit), a 429 turns into a per-card retry rather than
// stopping the whole run, an empty result reads as calm rather than an
// error, and the review button hands the right plan to the review panel.

vi.mock("@/lib/i18n/context", () => ({
  useT: () => (key: string, vars?: Record<string, unknown>) =>
    vars ? `${key}:${JSON.stringify(vars)}` : key,
}));

const reviewPanelCalls: unknown[] = [];
vi.mock("@/components/records/RecordReviewPanel", () => ({
  RecordReviewPanel: (props: { plan: { marker: string } }) => {
    reviewPanelCalls.push(props);
    return <div data-testid="review-panel">{props.plan.marker}</div>;
  },
}));

const fetchMock = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  reviewPanelCalls.length = 0;
  global.fetch = fetchMock as unknown as typeof fetch;
});
afterEach(() => cleanup());

function person(id: string, firstName: string) {
  return {
    id,
    firstName,
    surname: "",
    gender: "X" as const,
    birthDateRaw: "",
    deathDateRaw: "",
    alive: false as const,
    birthPlace: "",
  };
}

function jsonResponse(body: unknown, status = 200) {
  return { status, json: async () => body };
}

async function renderStep(people: ReturnType<typeof person>[], onContinue = vi.fn()) {
  const { DiscoveryStep } = await import("@/app/t/[treeId]/start/DiscoveryStep");
  render(
    <DiscoveryStep treeId="tree-1" people={people} modeCeiling="review" onContinue={onContinue} />
  );
}

describe("DiscoveryStep sequencing", () => {
  it("searches people one at a time, not all at once", async () => {
    let resolveFirst: (() => void) | null = null;
    const first = new Promise((resolve) => {
      resolveFirst = () => resolve(jsonResponse({ ok: true, plans: [] }));
    });
    fetchMock.mockImplementationOnce(() => first);
    fetchMock.mockImplementationOnce(async () => jsonResponse({ ok: true, plans: [] }));

    await renderStep([person("p1", "Anna"), person("p2", "Bert")]);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    // Second person's card must still be pending — no second fetch yet.
    expect(fetchMock).toHaveBeenCalledTimes(1);

    resolveFirst!();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });

  it("posts personId (and no others) to the enrich route for each card", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: true, plans: [] }));
    await renderStep([person("p1", "Anna")]);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/trees/tree-1/ai/records/enrich");
    expect(JSON.parse((init as RequestInit).body as string)).toEqual({ personId: "p1" });
  });
});

describe("DiscoveryStep results", () => {
  it("shows a calm empty state when nothing is found", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: true, plans: [] }));
    await renderStep([person("p1", "Anna")]);
    await waitFor(() =>
      expect(document.body.textContent).toContain('wizardDiscoveryNothing:{"name":"Anna"}')
    );
  });

  it("shows the hit count and a Review button when records are found", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ ok: true, plans: [{ marker: "plan-1" }, { marker: "plan-2" }] })
    );
    await renderStep([person("p1", "Anna")]);
    await waitFor(() =>
      expect(document.body.textContent).toContain(
        'wizardDiscoveryFound:{"count":2,"name":"Anna"}'
      )
    );
    expect(screen.getByText("wizardDiscoveryReview")).toBeTruthy();
  });

  it("opens the review panel with the selected plan", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: true, plans: [{ marker: "plan-1" }] }));
    await renderStep([person("p1", "Anna")]);
    await waitFor(() => expect(screen.getByText("wizardDiscoveryReview")).toBeTruthy());
    fireEvent.click(screen.getByText("wizardDiscoveryReview"));
    await waitFor(() => expect(screen.getByTestId("review-panel")).toBeTruthy());
    expect(reviewPanelCalls[0]).toMatchObject({
      treeId: "tree-1",
      modeCeiling: "review",
      plan: { marker: "plan-1" },
    });
  });

  it("turns a rate-limited response into a retry, without blocking the next person", async () => {
    fetchMock.mockImplementationOnce(async () => jsonResponse({ ok: false, error: "rate_limited" }, 429));
    fetchMock.mockImplementationOnce(async () => jsonResponse({ ok: true, plans: [] }));

    await renderStep([person("p1", "Anna"), person("p2", "Bert")]);

    await waitFor(() => expect(screen.getByText("wizardDiscoveryRetry")).toBeTruthy());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });

  it("retrying re-fires the search for that person only", async () => {
    fetchMock.mockImplementationOnce(async () => jsonResponse({ ok: false, error: "rate_limited" }, 429));
    await renderStep([person("p1", "Anna")]);
    await waitFor(() => expect(screen.getByText("wizardDiscoveryRetry")).toBeTruthy());

    fetchMock.mockImplementationOnce(async () => jsonResponse({ ok: true, plans: [] }));
    fireEvent.click(screen.getByText("wizardDiscoveryRetry"));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });
});

describe("DiscoveryStep continue", () => {
  it("Continue fires even when a plan was never reviewed", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: true, plans: [{ marker: "plan-1" }] }));
    const onContinue = vi.fn();
    await renderStep([person("p1", "Anna")], onContinue);
    fireEvent.click(screen.getByText("wizardContinue"));
    expect(onContinue).toHaveBeenCalledTimes(1);
  });
});
