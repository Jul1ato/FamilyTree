// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { EMPTY_WIZARD_SNAPSHOT, type WizardSnapshot } from "@/app/t/[treeId]/start/wizard-types";

const push = vi.fn();
const createHomePerson = vi.fn();
const addWizardParent = vi.fn();

vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/app/t/[treeId]/start/actions", () => ({ createHomePerson, addWizardParent }));
vi.mock("../../app/t/[treeId]/start/actions", () => ({ createHomePerson, addWizardParent }));
vi.mock("@/lib/i18n/context", () => ({
  useT: () => (key: string, vars?: Record<string, unknown>) =>
    vars ? `${key}:${JSON.stringify(vars)}` : key,
}));
// Discoveries has its own dedicated test file (discovery-step.test.tsx)
// — here it only needs to exist and hand control back.
vi.mock("@/app/t/[treeId]/start/DiscoveryStep", () => ({
  DiscoveryStep: ({ onContinue }: { onContinue: () => void }) => (
    <button type="button" onClick={onContinue}>
      discovery-continue
    </button>
  ),
}));

beforeEach(() => vi.clearAllMocks());
afterEach(() => cleanup());

function fillFirstName(value: string) {
  const inputs = screen.getAllByRole("textbox");
  fireEvent.change(inputs[0], { target: { value } });
}

async function renderWizard(
  initialSnapshot: WizardSnapshot = EMPTY_WIZARD_SNAPSHOT,
  discoveryConfigured = false
) {
  const { StartWizard } = await import("@/app/t/[treeId]/start/StartWizard");
  render(
    <StartWizard
      treeId="tree-1"
      initialSnapshot={initialSnapshot}
      discoveryConfigured={discoveryConfigured}
      modeCeiling="review"
    />
  );
}

describe("StartWizard — fresh tree", () => {
  it("starts at the 'about' step", async () => {
    await renderWizard();
    expect(screen.getByText("wizardAboutTitle")).toBeTruthy();
  });

  it("choosing 'myself' opens the root person form", async () => {
    await renderWizard();
    fireEvent.click(screen.getByText("wizardAboutMyself"));
    expect(screen.getByText("wizardRootTitleSelf")).toBeTruthy();
  });

  it("submitting the root form creates the person and moves to parents", async () => {
    createHomePerson.mockResolvedValue({ ok: true, personId: "root-1" });
    await renderWizard();
    fireEvent.click(screen.getByText("wizardAboutMyself"));
    fillFirstName("Julian");
    fireEvent.submit(document.querySelector("form")!);

    await waitFor(() => expect(createHomePerson).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByText("wizardFatherLabel")).toBeTruthy());
  });

  it("shows the server's error and does not advance on failure", async () => {
    createHomePerson.mockResolvedValue({ ok: false, message: "Name is required." });
    await renderWizard();
    fireEvent.click(screen.getByText("wizardAboutMyself"));
    fillFirstName("Julian");
    fireEvent.submit(document.querySelector("form")!);

    await waitFor(() => expect(document.body.textContent).toContain("Name is required."));
    expect(screen.queryByText("wizardFatherLabel")).toBeNull();
  });
});

describe("StartWizard — skipping every parent never strands the wizard", () => {
  it("skipping both father and mother lands on 'done', not a dead grandparents step", async () => {
    const snapshot: WizardSnapshot = { ...EMPTY_WIZARD_SNAPSHOT, root: { id: "root-1", firstName: "Julian", surname: "", gender: "X", birthDateRaw: "", deathDateRaw: "", alive: true, birthPlace: "" } };
    await renderWizard(snapshot, false);

    expect(screen.getByText("wizardFatherLabel")).toBeTruthy();
    fireEvent.click(screen.getByText("wizardSkipPerson"));
    await waitFor(() => expect(screen.getByText("wizardMotherLabel")).toBeTruthy());
    fireEvent.click(screen.getByText("wizardSkipPerson"));

    // No grandparent slot has an anchor (both parents skipped, neither
    // exists), and discoveries isn't configured — must land on 'done'.
    await waitFor(() => expect(screen.getByText("wizardDoneTitle")).toBeTruthy());
  });
});

describe("StartWizard — resume", () => {
  it("resumes at 'grandparents', on the first slot with a real anchor", async () => {
    const father = { id: "father-1", firstName: "Piet", surname: "de Groot", gender: "M" as const, birthDateRaw: "", deathDateRaw: "", alive: true, birthPlace: "" };
    const mother = { id: "mother-1", firstName: "Anna", surname: "Smit", gender: "V" as const, birthDateRaw: "", deathDateRaw: "", alive: true, birthPlace: "" };
    const snapshot: WizardSnapshot = {
      ...EMPTY_WIZARD_SNAPSHOT,
      root: { id: "root-1", firstName: "Julian", surname: "de Groot", gender: "X", birthDateRaw: "", deathDateRaw: "", alive: true, birthPlace: "" },
      father,
      mother,
    };
    await renderWizard(snapshot);
    expect(screen.getByText("wizardFathersFather")).toBeTruthy();
  });

  it("resumes at 'discoveries' once every slot is filled and discoveries is configured", async () => {
    const p = (id: string, gender: "M" | "V") => ({
      id, firstName: id, surname: "", gender, birthDateRaw: "", deathDateRaw: "", alive: false as const, birthPlace: "",
    });
    const snapshot: WizardSnapshot = {
      root: { id: "root-1", firstName: "Julian", surname: "", gender: "X", birthDateRaw: "", deathDateRaw: "", alive: true, birthPlace: "" },
      father: p("father-1", "M"),
      mother: p("mother-1", "V"),
      paternalGrandfather: p("pgf", "M"),
      paternalGrandmother: p("pgm", "V"),
      maternalGrandfather: p("mgf", "M"),
      maternalGrandmother: p("mgm", "V"),
    };
    await renderWizard(snapshot, true);
    expect(screen.getByText("discovery-continue")).toBeTruthy();
  });
});

describe("StartWizard — done step", () => {
  it("Open my tree pushes to the root person's tree URL", async () => {
    const snapshot: WizardSnapshot = {
      ...EMPTY_WIZARD_SNAPSHOT,
      root: { id: "root-1", firstName: "Julian", surname: "", gender: "X", birthDateRaw: "", deathDateRaw: "", alive: true, birthPlace: "" },
    };
    await renderWizard(snapshot, false);
    fireEvent.click(screen.getByText("wizardSkipPerson"));
    fireEvent.click(screen.getByText("wizardSkipPerson"));
    await waitFor(() => expect(screen.getByText("wizardOpenTree")).toBeTruthy());
    fireEvent.click(screen.getByText("wizardOpenTree"));
    expect(push).toHaveBeenCalledWith("/t/tree-1/tree-v6/root-1");
  });
});
