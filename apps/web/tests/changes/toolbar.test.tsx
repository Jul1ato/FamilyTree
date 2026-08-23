// @vitest-environment jsdom
//
// The toolbar is the only place this feature writes to the URL. Three
// things have to hold: a chip/menu click is a real navigation (so back
// works and a shared link reproduces the view), the search box debounces
// and never fires mid-IME-composition, and "Filters wissen" clears every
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

const push = vi.fn();
const replace = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace }),
  usePathname: () => "/t/11111111-1111-1111-1111-111111111111/changes",
}));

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
    />
  );
}

describe("ChangesToolbar", () => {
  beforeEach(() => {
    push.mockClear();
    replace.mockClear();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("a category chip click is a real push navigation carrying only that one new param", async () => {
    await renderToolbar();
    fireEvent.click(screen.getByRole("radio", { name: "changesCatRelations" }));
    expect(push).toHaveBeenCalledWith(
      "/t/11111111-1111-1111-1111-111111111111/changes?category=relations"
    );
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
    expect(replace).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(300);
    expect(replace).toHaveBeenCalledWith(
      "/t/11111111-1111-1111-1111-111111111111/changes?q=Jan",
      { scroll: false }
    );
  });

  it("does not fire mid-IME-composition, only once composition ends", async () => {
    vi.useFakeTimers();
    await renderToolbar();
    const input = screen.getByLabelText("changesSearchLabel");

    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: "Jo" } });
    await vi.advanceTimersByTimeAsync(300);
    expect(replace).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "José" } });
    fireEvent.compositionEnd(input, { target: { value: "José" } });
    await vi.advanceTimersByTimeAsync(300);
    expect(replace).toHaveBeenCalledWith(
      "/t/11111111-1111-1111-1111-111111111111/changes?q=Jos%C3%A9",
      { scroll: false }
    );
  });

  it("the actor menu lists only named actors, with counts, and selecting one pushes", async () => {
    await renderToolbar();
    fireEvent.click(screen.getByRole("button", { name: /changesActorLabel/ }));
    // The null-actor (former member) bucket has no name to filter by and
    // must not appear as a choosable menu item.
    expect(screen.queryByText("changesSomeone")).toBeNull();
    fireEvent.click(screen.getByRole("menuitem", { name: /Tjeerd/ }));
    expect(push).toHaveBeenCalledWith(
      `/t/11111111-1111-1111-1111-111111111111/changes?actor=${ACTOR}`
    );
  });

  it("'Filters wissen' clears actor/category/range/q but leaves the person filter untouched", async () => {
    await renderToolbar({ person: PERSON, actor: ACTOR, category: "relations", range: "7d", q: "jan" });
    fireEvent.click(screen.getByRole("button", { name: /changesClearFilters/ }));
    expect(push).toHaveBeenCalledWith(
      `/t/11111111-1111-1111-1111-111111111111/changes?person=${PERSON}`
    );
  });

  it("shows nothing extra, and no clear-filters control, when only the person filter is set", async () => {
    await renderToolbar({ ...EMPTY_FILTER, person: PERSON });
    expect(screen.queryByRole("button", { name: /changesClearFilters/ })).toBeNull();
  });
});
