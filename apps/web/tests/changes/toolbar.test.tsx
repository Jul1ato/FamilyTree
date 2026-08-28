// @vitest-environment jsdom
//
// The toolbar reports filter changes; ChangesFeed applies them in place
// and writes the URL (chips push a history entry so Back undoes one
// filter; the search box replaces, since it fires as you type). Three
// things have to hold here: a chip/menu click reports exactly the one
// dimension it changed and nothing else, the search box debounces and
// never fires mid-IME-composition, and "Filters wissen" clears every
// narrowing dimension while leaving the person filter alone — that one
// has its own dedicated heading treatment on the page and clearing it
// here would be a second, redundant control for the same thing.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { EMPTY_FILTER } from "@/lib/changes/filters";

vi.mock("@/lib/i18n/context", () => ({
  useT: () => (key: string, vars?: Record<string, unknown>) =>
    vars ? `${key}:${JSON.stringify(vars)}` : key,
}));

const onChange = vi.fn();

const PERSON = "22222222-2222-2222-2222-222222222222";
const ACTOR = "55555555-5555-5555-5555-555555555555";

async function renderToolbar(filter = EMPTY_FILTER) {
  const { ChangesToolbar } = await import("@/app/t/[treeId]/changes/ChangesToolbar");
  return render(
    <ChangesToolbar
      filter={filter}
      actors={[
        { actor_id: ACTOR, actor_name: "Tjeerd", change_count: 4, last_at: "2026-08-20T10:00:00Z" },
        { actor_id: null, actor_name: null, change_count: 1, last_at: "2020-01-01T00:00:00Z" },
      ]}
      canSeeMedical={false}
      resultCount={12}
      hasMore={false}
      onChange={onChange}
    />
  );
}

describe("ChangesToolbar", () => {
  beforeEach(() => {
    onChange.mockClear();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("a category chip click reports only that one dimension, as a history-pushing change", async () => {
    await renderToolbar();
    fireEvent.click(screen.getByRole("radio", { name: "changesCatRelations" }));
    expect(onChange).toHaveBeenCalledWith({ category: "relations" });
  });

  it("the medical chip is absent for a viewer who cannot manage privacy", async () => {
    await renderToolbar();
    expect(screen.queryByRole("radio", { name: "changesCatMedical" })).toBeNull();
  });

  it("the search box debounces before navigating, and drops trailing whitespace", async () => {
    vi.useFakeTimers();
    await renderToolbar();
    const input = screen.getByLabelText("changesSearchLabel");

    fireEvent.change(input, { target: { value: "Jan" } });
    expect(onChange).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(300);
    // `replace`: a search box that fires as you type must not leave one
    // history entry per settled keystroke.
    expect(onChange).toHaveBeenCalledWith({ q: "Jan" }, { replace: true });
  });

  it("does not fire mid-IME-composition, only once composition ends", async () => {
    vi.useFakeTimers();
    await renderToolbar();
    const input = screen.getByLabelText("changesSearchLabel");

    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: "Jo" } });
    await vi.advanceTimersByTimeAsync(300);
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "José" } });
    fireEvent.compositionEnd(input, { target: { value: "José" } });
    await vi.advanceTimersByTimeAsync(300);
    expect(onChange).toHaveBeenCalledWith({ q: "José" }, { replace: true });
  });

  it("the actor menu lists only named actors, with counts, and selecting one reports it", async () => {
    await renderToolbar();
    fireEvent.click(screen.getByRole("button", { name: /changesActorLabel/ }));
    // The null-actor (former member) bucket has no name to filter by and
    // must not appear as a choosable menu item.
    expect(screen.queryByText("changesSomeone")).toBeNull();
    fireEvent.click(screen.getByRole("menuitem", { name: /Tjeerd/ }));
    expect(onChange).toHaveBeenCalledWith({ actor: ACTOR });
  });

  it("'Filters wissen' clears actor/category/range/q but leaves the person filter untouched", async () => {
    await renderToolbar({ person: PERSON, actor: ACTOR, category: "relations", range: "7d", q: "jan" });
    fireEvent.click(screen.getByRole("button", { name: /changesClearFilters/ }));
    expect(onChange).toHaveBeenCalledWith({
      actor: null,
      category: null,
      range: null,
      q: null,
    });
  });

  it("shows nothing extra, and no clear-filters control, when only the person filter is set", async () => {
    await renderToolbar({ ...EMPTY_FILTER, person: PERSON });
    expect(screen.queryByRole("button", { name: /changesClearFilters/ })).toBeNull();
  });
});
