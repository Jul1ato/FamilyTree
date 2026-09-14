// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { LinkedNotes } from "@/components/tree/LinkedNotes";

afterEach(cleanup);

it("opens an archived PDF with its page reference without losing surrounding notes", () => {
  const url = "https://app.stamboom.xyz/api/record-scans/tree/ruben.pdf#page=8";
  const { container } = render(<LinkedNotes text={`Bron: ${url}\nDatum onzeker.`} />);
  const link = screen.getByRole("link");
  expect(link.getAttribute("href")).toBe(url);
  expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  expect(container.textContent).toBe(`Bron: ${url}\nDatum onzeker.`);
});

it("keeps sentence punctuation outside links and balanced URL parentheses inside", () => {
  render(<LinkedNotes text="Bron (https://example.com/record). Zie https://example.com/Name_(family)." />);
  expect(screen.getAllByRole("link").map(a => a.getAttribute("href"))).toEqual([
    "https://example.com/record", "https://example.com/Name_(family)",
  ]);
});

it("does not interpret HTML or executable URL schemes from family notes", () => {
  const text = '<script>alert(1)</script> javascript:alert(1) data:text/html,test';
  const { container } = render(<LinkedNotes text={text} />);
  expect(screen.queryByRole("link")).toBeNull();
  expect(container.querySelector("script")).toBeNull();
  expect(container.textContent).toBe(text);
});
