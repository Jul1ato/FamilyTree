// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { PrintOptions } from "@/components/tree/PrintOptions";

afterEach(cleanup);
const values = { chart: "current", paper: "sheet", style: "classic", person: "p1", title: "", facts: "years", gensUp: "6", gensDown: "6", view: "branch" };
function setup() {
  return render(<PrintOptions locale="en" action="/chart" values={values} persons={[{ id: "p1", name: "Alex" }]} />);
}
describe("chart editor", () => {
  it("defaults to a continuous PDF and reveals paper settings only on request", () => {
    const { container } = setup();
    const form = container.querySelector("form")!;
    expect(new FormData(form).get("paper")).toBe("sheet");
    expect(screen.queryByLabelText("Paper size")).toBeNull();
    fireEvent.click(screen.getByLabelText("Print on paper"));
    fireEvent.change(screen.getByLabelText("Paper size"), { target: { value: "letter" } });
    expect(new FormData(form).get("paper")).toBe("letter");
    fireEvent.click(screen.getByLabelText("Print on paper"));
    expect(new FormData(form).getAll("paper")).toEqual(["sheet"]);
    expect(screen.queryByLabelText("Orientation")).toBeNull();
  });
  it("shows only relevant generation controls while preserving values and style choices", () => {
    const { container } = setup();
    fireEvent.click(screen.getByLabelText("Ancestors"));
    expect(screen.queryByLabelText("Descendant generations")).toBeNull();
    fireEvent.click(screen.getByLabelText("Heritage"));
    const data = new FormData(container.querySelector("form")!);
    expect(data.get("chart")).toBe("ancestors");
    expect(data.get("style")).toBe("sepia");
    expect(data.get("gensDown")).toBe("6");
  });
});
