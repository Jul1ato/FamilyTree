// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
vi.mock("@/lib/i18n/context", () => ({ useT: () => (key: string) => key }));
vi.mock("@/app/t/[treeId]/tree/[personId]/actions", () => ({
  createMedicalCondition: vi.fn(),
  deleteMedicalCondition: vi.fn(),
  updateMedicalCondition: vi.fn(),
  uploadMedicalDocument: vi.fn(),
  updateMedicalDocument: vi.fn(),
  deleteMedicalDocument: vi.fn(),
}));
vi.mock("@/components/tree/PersonDrawer", () => ({
  SectionHeader: () => null,
  Field: () => null,
  FormError: () => null,
  PencilIcon: () => null,
  PlusIcon: () => null,
  RelationDetailRow: () => null,
  TrashIcon: () => null,
  btnDangerCls: "",
  btnPrimaryCls: "",
  btnSecondaryCls: "",
  inputCls: "",
}));
import { MedicalSection } from "@/components/tree/MedicalSection";
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it("fetches medical details only after opening and resets for a different person", async () => {
  const fetch = vi.fn(async (_url: string) => Response.json({ conditions: [] }));
  vi.stubGlobal("fetch", fetch);
  const props = {
    treeId: "tree",
    personId: "first",
    editing: false,
    canManagePrivacy: false,
    onSaved: () => {},
  };
  const { container, rerender } = render(<MedicalSection {...props} />);
  expect(fetch).not.toHaveBeenCalled();
  const details = container.querySelector("details")!;
  details.open = true;
  fireEvent(details, new Event("toggle"));
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  expect(String(fetch.mock.calls[0][0])).toContain("/first/medical");
  rerender(<MedicalSection {...props} personId="second" />);
  expect(container.querySelector("details")?.open).toBe(false);
  expect(fetch).toHaveBeenCalledTimes(1);
});
