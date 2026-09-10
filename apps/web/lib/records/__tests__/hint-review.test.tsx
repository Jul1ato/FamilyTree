// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useEffect, useState, type ComponentType } from "react";
vi.mock("@/lib/i18n/context", () => ({ useT: () => (key: string) => key }));
vi.mock("next/dynamic", () => ({ default: (loader: () => Promise<ComponentType<any>>) => {
  return function Loaded(props: any) {
    const [Component, setComponent] = useState<ComponentType<any> | null>(null);
    useEffect(() => { void loader().then(C => setComponent(() => C)); }, []);
    return Component ? <Component {...props} /> : <p>Loading panel</p>;
  };
} }));
vi.mock("@/components/records/RecordReviewPanel", () => ({ RecordReviewPanel: ({ plan, onDone }: any) => <div><p>{plan.source.title}</p><button onClick={() => onDone({ failed: 0, applied: 1, hintId: "a" })}>Apply test</button></div> }));
import { HintReviewDialog } from "@/components/records/HintReviewDialog";
const props = { treeId: "tree", hintId: "a", modeCeiling: "review" as const, onClose: vi.fn() };
const answer = (title: string) => ({ ok: true, json: async () => ({ ok: true, plan: { source: { title } } }) });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });
describe("direct hint review", () => {
  it("opens a closable dialog synchronously while the request is pending", async () => {
    let release!: (value: unknown) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise(resolve => { release = resolve; })));
    render(<HintReviewDialog {...props} />);
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByRole("status")).toBeTruthy();
    fireEvent.click(screen.getByText("shareBranchClose"));
    expect(props.onClose).toHaveBeenCalledTimes(1);
    await act(async () => { release(answer("source")); });
  });
  it("ignores a stale response after switching records", async () => {
    let release!: (value: unknown) => void;
    vi.stubGlobal("fetch", vi.fn().mockImplementationOnce(() => new Promise(resolve => { release = resolve; })).mockResolvedValueOnce(answer("second")));
    const view = render(<HintReviewDialog {...props} />);
    view.rerender(<HintReviewDialog {...props} hintId="b" />);
    await screen.findByText("second");
    await act(async () => { release(answer("first")); });
    expect(screen.queryByText("first")).toBeNull();
  });
  it("does not reopen after closing during loading", async () => {
    let release!: (value: unknown) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise(resolve => { release = resolve; })));
    const view = render(<HintReviewDialog {...props} />); view.unmount();
    await act(async () => { release(answer("late")); });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("retries a transient failure and propagates approval without dismissing success", async () => {
    const onApplied = vi.fn(), changed = vi.fn();
    window.addEventListener("records-changed", changed);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce({ ok: false, json: async () => ({ error: "provider_unavailable", url: "https://example.test/record" }) }).mockResolvedValueOnce(answer("retried")));
    render(<HintReviewDialog {...props} onApplied={onApplied} />);
    fireEvent.click(await screen.findByText("recResolveRetry"));
    fireEvent.click(await screen.findByText("Apply test"));
    expect(onApplied).toHaveBeenCalledTimes(1); expect(changed).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("dialog")).toBeTruthy();
    window.removeEventListener("records-changed", changed);
  });
  it("has no retry for a decided hint, and Escape restores focus", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, json: async () => ({ error: "hint_decided" }) }));
    const opener = document.createElement("button"); document.body.append(opener); opener.focus();
    const view = render(<HintReviewDialog {...props} />);
    await screen.findByText("findsAlreadyHandled");
    expect(screen.queryByText("recResolveRetry")).toBeNull();
    fireEvent.keyDown(window, { key: "Escape" }); expect(props.onClose).toHaveBeenCalledTimes(1);
    view.unmount(); expect(document.activeElement).toBe(opener); opener.remove();
  });
});
