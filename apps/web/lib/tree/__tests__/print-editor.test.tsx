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

it("keeps a large archive's person selector small and can select people beyond the first results", () => {
  const persons = Array.from({ length: 13307 }, (_, i) => ({ id: `p${i}`, name: `Person ${i}` }));
  const { container } = render(<PrintOptions locale="en" action="/chart" values={{ ...values, person: "p13000" }} persons={persons} />);
  const select = screen.getByLabelText("Main person") as HTMLSelectElement;
  expect(select.options.length).toBeLessThanOrEqual(51);
  expect(select.value).toBe("p13000");
  fireEvent.change(screen.getByLabelText("Find a person"), { target: { value: "Person 13306" } });
  expect(select.options.length).toBe(2);
  fireEvent.change(select, { target: { value: "p13306" } });
  fireEvent.change(screen.getByLabelText("Find a person"), { target: { value: "no matching person" } });
  expect(select.options.length).toBe(1);
  expect(new FormData(container.querySelector("form")!).get("person")).toBe("p13306");
  expect(new FormData(container.querySelector("form")!).get("view")).toBe("branch");
});
