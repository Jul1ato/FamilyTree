// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";

const push = vi.fn();
const createFirstPerson = vi.fn();

vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/app/t/[treeId]/start/actions", () => ({ createFirstPerson }));
vi.mock("../../app/t/[treeId]/start/actions", () => ({ createFirstPerson }));
vi.mock("@/lib/i18n/context", () => ({
  useT: () => (key: string, vars?: Record<string, unknown>) =>
    vars ? `${key}:${JSON.stringify(vars)}` : key,
}));

async function renderForm() {
  const { AddFirstPersonForm } = await import("@/app/t/[treeId]/start/AddFirstPersonForm");
  render(<AddFirstPersonForm treeId="tree-1" />);
}

beforeEach(() => vi.clearAllMocks());
afterEach(() => cleanup());

describe("AddFirstPersonForm", () => {
  it("submits first name, surname, and the selected gender", async () => {
    createFirstPerson.mockResolvedValue({ ok: true, personId: "person-1" });
    await renderForm();

    const [firstNameInput, surnameInput] = screen.getAllByRole("textbox");
    fireEvent.change(firstNameInput, { target: { value: "Anna" } });
    fireEvent.change(surnameInput, { target: { value: "Smit" } });
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "V" } });
    fireEvent.submit(document.querySelector("form")!);

    await waitFor(() =>
      expect(createFirstPerson).toHaveBeenCalledWith("tree-1", {
        firstName: "Anna",
        surname: "Smit",
        gender: "V",
      })
    );
  });

  it("pushes to the new person's tree URL on success", async () => {
    createFirstPerson.mockResolvedValue({ ok: true, personId: "person-1" });
    await renderForm();

    fireEvent.change(screen.getAllByRole("textbox")[0], { target: { value: "Anna" } });
    fireEvent.submit(document.querySelector("form")!);

    await waitFor(() => expect(push).toHaveBeenCalledWith("/t/tree-1/tree-v6/person-1"));
  });

  it("shows an inline error and does not navigate on failure", async () => {
    createFirstPerson.mockResolvedValue({ ok: false, message: "Name is required." });
    await renderForm();

    fireEvent.change(screen.getAllByRole("textbox")[0], { target: { value: "Anna" } });
    fireEvent.submit(document.querySelector("form")!);

    await waitFor(() => expect(document.body.textContent).toContain("Name is required."));
    expect(push).not.toHaveBeenCalled();
  });
});
