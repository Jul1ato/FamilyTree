// @vitest-environment jsdom
import {useState} from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
vi.mock("next/navigation",()=>({useRouter:()=>({push:vi.fn()})}));
import { PhotosWorkspace } from "@/components/photos/PhotosWorkspace";
vi.mock("next/dynamic", () => ({ default: () => () => <div>3D viewer</div> }));
vi.mock("@/lib/i18n/context", () => ({ useLocale: () => ({ locale: "en" }), useT: () => (key: string) => key }));
vi.mock("@/lib/query/provider",()=>({useSessionViewState:(_key:string,initial:unknown)=>useState(initial)}));
afterEach(cleanup);
const items = ["Anna", "Jan"].map((name, i) => ({ id: String(i), personId: String(i), name, src: `/api/photos/${i}`, preview: `/api/photos/${i}`, caption: "", date: "" }));
const props = { treeId: "tree", portraits: false, items, page: 1, total: 2, query: "", failed: false };
it("browses photos in the modal and closes it", () => {
  render(<PhotosWorkspace {...props} />);
  fireEvent.click(screen.getByRole("button", { name: /Anna/ }));
  const modal = screen.getByRole("dialog");
  expect(within(modal).getByRole("heading").textContent).toBe("Anna");
  fireEvent.click(within(modal).getByRole("button", { name: "Next" }));
  expect(within(modal).getByRole("heading").textContent).toBe("Jan");
  expect(within(modal).getByRole("link", { name: "View person" }).getAttribute("href")).toBe("/t/tree/tree-v6/1");
  fireEvent.click(within(modal).getByRole("button", { name: "Close" }));
  expect(screen.queryByRole("dialog")).toBeNull();
});
it("preserves the mode and search when paging", () => {
  render(<PhotosWorkspace {...props} portraits total={80} query="Anna" />);
  expect(screen.getByRole("link", { name: "Next" }).getAttribute("href")).toBe("/t/tree/photos?view=portraits&page=2&q=Anna");
});
it("distinguishes errors from an empty gallery", () => {
  render(<PhotosWorkspace {...props} items={[]} failed />);
  expect(screen.getByRole("alert").textContent).toContain("could not be loaded");
  expect(screen.queryByText(/No photos yet/)).toBeNull();
});
it("shows a shared photograph once and links the occasion and pictured people", () => {
  const photo = { ...items[0], id: "shared", personId: null, name: "Grandparents’ anniversary", caption: "On the beach", album: { id: "occasion", title: "Grandparents’ anniversary" }, people: [{ id: "child", name: "Child" }, { id: "grandparent", name: "Grandparent" }] };
  render(<PhotosWorkspace {...props} items={[photo]} total={1} />);
  expect(screen.getAllByRole("button", { name: "On the beach" })).toHaveLength(1);
  expect(screen.getByRole("link", { name: /Grandparents’ anniversary/ }).getAttribute("href")).toBe("/t/tree/albums/occasion");
  fireEvent.click(screen.getByRole("button", { name: "On the beach" }));
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).getByRole("link", { name: "Child" }).getAttribute("href")).toBe("/t/tree/persons/child");
  expect(within(dialog).queryByRole("link", { name: "View person" })).toBeNull();
  expect(within(dialog).getByRole("link", { name: /View album/ }).getAttribute("href")).toBe("/t/tree/albums/occasion");
});
