// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useEffect, useState, type ComponentType, type ReactNode } from "react";
const research = vi.hoisted(() => ({ ready: false, mounted: vi.fn(), onReady: null as null | ((ready: boolean) => void) }));
vi.mock("@/lib/i18n/context", () => ({ useT: () => (key: string, args?: { count: number }) => args ? `${key}:${args.count}` : key, useLocale: () => ({ locale: "en" }) }));
vi.mock("next/link", () => ({ default: ({ children, ...props }: any) => <a {...props}>{children}</a> }));
vi.mock("next/dynamic", () => ({ default: (loader: () => Promise<any>) => function Loaded(props: any) {
  const [Component, setComponent] = useState<ComponentType<any> | null>(null);
  useEffect(() => { void loader().then(m => setComponent(() => m.default ?? m)); }, []);
  return Component ? <Component {...props} /> : <p>Loading</p>;
} }));
vi.mock("@/components/records/ResearchWorkspace", () => ({ ResearchWorkspace: ({ onReady }: any) => {
  useEffect(() => { research.mounted(); research.onReady = onReady; onReady(research.ready); }, [onReady]);
  return <p>Research workspace</p>;
} }));
vi.mock("@/components/records/RecordReviewPanel", () => ({ RecordReviewPanel: ({ plan }: any) => <p>{plan.source.title}</p> }));
vi.mock("@/components/records/RecordScanUploader", () => ({ RecordScanUploader: () => null }));
vi.mock("@/components/records/FindsPanel", () => ({ FindsPanel: ({ onReviewRequest }: any) => <button onClick={() => onReviewRequest("hint")}>Inbox Review</button> }));
vi.mock("@/components/tree/PersonDrawer", () => ({ SectionHeader: ({ children }: { children: ReactNode }) => <h3>{children}</h3> }));
import { RecordsWorkspace } from "@/components/records/RecordsWorkspace";
import { FindsSection } from "@/components/tree/FindsSection";
import { HintReviewDialog } from "@/components/records/HintReviewDialog";
const workspace = { treeId: "tree", modeCeiling: "review" as const, availableProviders: [], aiConfigured: true, focus: null };
const resolved = { ok: true, json: async () => ({ ok: true, plan: { source: { title: "Resolved record" } } }) };
beforeEach(() => { research.ready = false; research.onReady = null; research.mounted.mockClear(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
describe("Review entry points", () => {
  it.each([false, true])("keeps the inbox dialog open when research readiness starts at %s", async ready => {
    research.ready = ready;
    let release!: (value: unknown) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise(resolve => { release = resolve; })));
    render(<RecordsWorkspace {...workspace} />);
    fireEvent.click(screen.getByText("Inbox Review"));
    expect(screen.getByRole("dialog")).toBeTruthy();
    await act(async () => { research.onReady?.(!ready); release(resolved); });
    await screen.findByText("Resolved record");
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
  });
  it("a direct hint link does not mount research in review-only mode", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(resolved));
    render(<RecordsWorkspace {...workspace} initialHintId="hint" reviewOnly />);
    expect(screen.getByRole("dialog")).toBeTruthy();
    await screen.findByText("Resolved record");
    expect(research.mounted).not.toHaveBeenCalled();
  });
  it("expands grouped drawer sources and opens the shared dialog for the selected source", async () => {
    const hints = ["one", "two", "three", "four", "five"].map(id => ({ id, personId: "person", personName: "Jan", score: 85,
      externalId: id, url: `https://example.test/${id}`, alsoFor: [], explanation: null, explanationLocale: null,
      summary: { eventtype: "Birth", eventplace: "Delft", birth_year: 1850 } }));
    const fetch = vi.fn().mockImplementation((url: string) => Promise.resolve(url.endsWith("/resolve") ? resolved : { ok: true, json: async () => ({ ok: true, hints }) }));
    vi.stubGlobal("fetch", fetch);
    function Drawer() {
      const [hintId, setHintId] = useState<string | null>(null);
      return <><FindsSection treeId="tree" personId="person" onReviewHint={setHintId} />{hintId && <HintReviewDialog treeId="tree" hintId={hintId} modeCeiling="review" onClose={() => setHintId(null)} />}</>;
    }
    render(<Drawer />);
    fireEvent.click(await screen.findByText(/findsSources:5/));
    fireEvent.click(screen.getAllByText("findsReview")[2]);
    expect(screen.getByRole("dialog")).toBeTruthy();
    await screen.findByText("Resolved record");
    expect(fetch.mock.calls.some(([url]) => url.includes("/hints/three/resolve"))).toBe(true);
  });
});
