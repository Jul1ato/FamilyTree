import { describe, it, expect } from "vitest";
import {
  deriveStep,
  slotParents,
  orderedWizardPeople,
  EMPTY_WIZARD_SNAPSHOT,
  type WizardPersonSnapshot,
  type WizardSnapshot,
} from "@/app/t/[treeId]/start/wizard-types";

function person(id: string, gender: "M" | "V" | "X", overrides: Partial<WizardPersonSnapshot> = {}): WizardPersonSnapshot {
  return {
    id,
    firstName: id,
    surname: "",
    gender,
    birthDateRaw: "",
    deathDateRaw: "",
    alive: null,
    birthPlace: "",
    ...overrides,
  };
}

describe("deriveStep", () => {
  it("starts at 'about' when there is no root person yet", () => {
    expect(deriveStep(EMPTY_WIZARD_SNAPSHOT)).toBe("about");
  });

  it("moves to 'parents' once a root exists but a parent is missing", () => {
    const snapshot: WizardSnapshot = { ...EMPTY_WIZARD_SNAPSHOT, root: person("root", "X") };
    expect(deriveStep(snapshot)).toBe("parents");
  });

  it("stays at 'parents' when only one of the two parents exists", () => {
    const snapshot: WizardSnapshot = {
      ...EMPTY_WIZARD_SNAPSHOT,
      root: person("root", "X"),
      father: person("father", "M"),
    };
    expect(deriveStep(snapshot)).toBe("parents");
  });

  it("moves to 'grandparents' once both parents exist but a grandparent is missing", () => {
    const snapshot: WizardSnapshot = {
      ...EMPTY_WIZARD_SNAPSHOT,
      root: person("root", "X"),
      father: person("father", "M"),
      mother: person("mother", "V"),
    };
    expect(deriveStep(snapshot)).toBe("grandparents");
  });

  it("moves to 'discoveries' once all seven slots are filled", () => {
    const snapshot: WizardSnapshot = {
      root: person("root", "X"),
      father: person("father", "M"),
      mother: person("mother", "V"),
      paternalGrandfather: person("pgf", "M"),
      paternalGrandmother: person("pgm", "V"),
      maternalGrandfather: person("mgf", "M"),
      maternalGrandmother: person("mgm", "V"),
    };
    expect(deriveStep(snapshot)).toBe("discoveries");
  });
});

describe("slotParents", () => {
  it("puts M in the father slot and V in the mother slot regardless of order", () => {
    const { father, mother } = slotParents([person("a", "V"), person("b", "M")]);
    expect(father?.id).toBe("b");
    expect(mother?.id).toBe("a");
  });

  it("fills the first empty slot with an X parent, first-seen order", () => {
    const { father, mother } = slotParents([person("a", "X"), person("b", "X")]);
    expect(father?.id).toBe("a");
    expect(mother?.id).toBe("b");
  });

  it("an X parent fills mother's slot when father is already M", () => {
    const { father, mother } = slotParents([person("a", "M"), person("b", "X")]);
    expect(father?.id).toBe("a");
    expect(mother?.id).toBe("b");
  });

  it("returns nulls for both slots given no parents", () => {
    expect(slotParents([])).toEqual({ father: null, mother: null });
  });
});

describe("orderedWizardPeople", () => {
  it("orders oldest generation first: grandparents, then parents, then root", () => {
    const snapshot: WizardSnapshot = {
      root: person("root", "X"),
      father: person("father", "M"),
      mother: person("mother", "V"),
      paternalGrandfather: person("pgf", "M"),
      paternalGrandmother: person("pgm", "V"),
      maternalGrandfather: person("mgf", "M"),
      maternalGrandmother: person("mgm", "V"),
    };
    expect(orderedWizardPeople(snapshot).map((p) => p.id)).toEqual([
      "pgf", "pgm", "mgf", "mgm", "father", "mother", "root",
    ]);
  });

  it("skips unfilled slots without leaving gaps", () => {
    const snapshot: WizardSnapshot = {
      ...EMPTY_WIZARD_SNAPSHOT,
      root: person("root", "X"),
      father: person("father", "M"),
    };
    expect(orderedWizardPeople(snapshot).map((p) => p.id)).toEqual(["father", "root"]);
  });
});
