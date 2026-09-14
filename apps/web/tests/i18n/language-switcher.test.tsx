// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
const mock = vi.hoisted(() => ({ setLocale: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mock.refresh }) }));
vi.mock("@/lib/i18n/context", () => ({ useLocale: () => ({ locale: "en", setLocale: mock.setLocale }) }));
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
afterEach(() => { cleanup(); vi.clearAllMocks(); });
it("offers Polish directly and refreshes server-rendered copy on selection", () => {
  render(<LanguageSwitcher />);
  expect(screen.getAllByRole("option").map((el) => el.textContent)).toEqual(["Nederlands", "English", "Polski"]);
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "pl" } });
  expect(mock.setLocale).toHaveBeenCalledWith("pl"); expect(mock.refresh).toHaveBeenCalledOnce();
});
