// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { RecordReviewPanel } from "@/components/records/RecordReviewPanel";
import { normalizeExtractedRecord } from "../../extraction";
import { extractionToPlan } from "../../to-plan";
import { defaultSelections, applyReviewPlan } from "../../apply";

vi.mock("@/lib/i18n/context", () => ({ useT: () => (key: string) => key }));
vi.mock("../../apply", async (original) => ({
  ...(await original<typeof import("../../apply")>()),
  applyReviewPlan: vi
    .fn()
    .mockResolvedValue({ applied: 1, failed: 0, results: [] }),
}));
const plan = extractionToPlan({
  record: normalizeExtractedRecord({
    recordType: "birth",
    persons: [{ ref: "p1", name: "Jan", confidence: "high" }],
    relationships: [],
  }),
  persons: [],
  provenance: {
    kind: "provider",
    provider: "openarch",
    externalId: "fixture:1",
    url: "https://example.test/1",
  },
});
const selected = () => ({
  ...defaultSelections(plan, "review"),
  persons: { p1: { decision: { kind: "create" as const }, overwrite: [] } },
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});
describe("persistent human review", () => {
  it("never applies an automatic legacy link without a user decision", async () => {
    vi.useFakeTimers();
    render(
      <RecordReviewPanel
        treeId="tree"
        plan={plan}
        modeCeiling="auto"
        initialMode="auto"
      />,
    );
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(applyReviewPlan).not.toHaveBeenCalled();
  });
  it("flushes the latest source edit when the dialog closes within 500ms", () => {
    vi.useFakeTimers();
    const save = vi.fn();
    const view = render(
      <RecordReviewPanel
        treeId="tree"
        plan={plan}
        modeCeiling="review"
        onDraftChange={save}
      />,
    );
    fireEvent.change(screen.getByLabelText("recSourceTitle"), {
      target: { value: "Corrected archive citation" },
    });
    view.unmount();
    expect(save).toHaveBeenLastCalledWith(
      expect.objectContaining({
        source: expect.objectContaining({
          title: "Corrected archive citation",
        }),
      }),
    );
  });
  it("waits for the persistent draft save before the atomic approval", async () => {
    let release!: () => void;
    const save = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    render(
      <RecordReviewPanel
        treeId="tree"
        plan={plan}
        modeCeiling="review"
        savedSelections={selected()}
        onDraftChange={save}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "recApply" }));
    expect(applyReviewPlan).not.toHaveBeenCalled();
    await act(async () => release());
    expect(applyReviewPlan).toHaveBeenCalledOnce();
  });
  it("does not approve after a concurrent draft-save conflict", async () => {
    const save = vi.fn().mockRejectedValue(new Error("stale_review"));
    render(
      <RecordReviewPanel
        treeId="tree"
        plan={plan}
        modeCeiling="review"
        savedSelections={selected()}
        onDraftChange={save}
      />,
    );
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "recApply" })),
    );
    expect(applyReviewPlan).not.toHaveBeenCalled();
  });
});
