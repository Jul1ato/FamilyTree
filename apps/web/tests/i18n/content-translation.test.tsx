// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ContentTranslation, useContentTranslation } from "@/components/tree/ContentTranslation";
import { contentBatches } from "@/lib/i18n/content";

let locale = "en";
vi.mock("@/lib/i18n/context", () => ({ useLocale: () => ({ locale }) }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); locale = "en"; });
function Note({ text }: { text: string }) {
  const translate = useContentTranslation();
  return <p>{translate(text)}</p>;
}
function View({ text = "Vermoedelijk geboren in Leiden.", enabled = true }: { text?: string; enabled?: boolean }) {
  return <ContentTranslation treeId="tree" texts={[text]} enabled={enabled}><Note text={text} /></ContentTranslation>;
}
const translated = "Probably born in Leiden.";
const success = () => ({ ok: true, json: async () => ({ texts: [translated] }) });

describe("archival content translations", () => {
  it("keeps Polish and English translations separate when switching languages", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(success()).mockResolvedValueOnce({ ok: true, json: async () => ({ texts: ["Prawdopodobnie urodzony w Lejdzie."] }) });
    vi.stubGlobal("fetch", fetcher);
    const view = render(<View />); await screen.findByText(translated);
    locale = "pl"; view.rerender(<View />);
    await screen.findByText("Prawdopodobnie urodzony w Lejdzie.");
    expect(JSON.parse(fetcher.mock.calls[1][1].body).locale).toBe("pl");
    fireEvent.click(screen.getByText("Pokaż oryginał"));
    expect(screen.getByText("Vermoedelijk geboren in Leiden.")).toBeTruthy();
    fireEvent.click(screen.getByText("Pokaż po polsku"));
    locale = "en"; view.rerender(<View />); await screen.findByText(translated);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("translates English reading mode and keeps the original available without another request", async () => {
    const fetcher = vi.fn().mockResolvedValue(success()); vi.stubGlobal("fetch", fetcher);
    const view = render(<View />);
    await screen.findByText(translated);
    fireEvent.click(screen.getByText("Show original"));
    expect(screen.getByText("Vermoedelijk geboren in Leiden.")).toBeTruthy();
    fireEvent.click(screen.getByText("Show English"));
    expect(screen.getByText(translated)).toBeTruthy();
    locale = "nl"; view.rerender(<View />);
    expect(screen.getByText("Vermoedelijk geboren in Leiden.")).toBeTruthy();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("does not send original text in Dutch, edit, or restricted mode", () => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    locale = "nl";
    const view = render(<View />);
    locale = "en"; view.rerender(<View enabled={false} />);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("keeps the original and offers a retry on failure", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce({ ok: false }).mockResolvedValueOnce(success());
    vi.stubGlobal("fetch", fetcher); render(<View />);
    await screen.findByText("Retry");
    expect(screen.getByText("Vermoedelijk geboren in Leiden.")).toBeTruthy();
    fireEvent.click(screen.getByText("Retry"));
    await screen.findByText(translated);
  });
  it("never applies a late translation to changed source text", async () => {
    let resolve!: (value: unknown) => void;
    vi.stubGlobal("fetch", vi.fn().mockImplementationOnce(() => new Promise((r) => { resolve = r; })).mockResolvedValueOnce({ ok: false }));
    const view = render(<View />);
    view.rerender(<View text="Overleden in Delft." />);
    resolve(success());
    await waitFor(() => expect(screen.getByText("Retry")).toBeTruthy());
    expect(screen.getByText("Overleden in Delft.")).toBeTruthy();
    expect(screen.queryByText(translated)).toBeNull();
  });
  it("deduplicates text and bounds batches without truncating source paragraphs", () => {
    const text = "a".repeat(10_000);
    expect(contentBatches([text, text, "b".repeat(3000), " "])).toEqual([[text], ["b".repeat(3000)]]);
    expect(contentBatches(Array.from({ length: 41 }, (_, i) => String(i))).map((b) => b.length)).toEqual([40, 1]);
  });
});
