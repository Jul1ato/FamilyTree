// Shared shapes for the /start onboarding wizard. Split from
// wizard-snapshot.ts (which is server-only) so the client step machine
// and its tests can import the types without pulling in a DB client.

export type WizardPersonSnapshot = {
  id: string;
  firstName: string;
  surname: string;
  gender: "M" | "V" | "X";
  birthDateRaw: string;
  deathDateRaw: string;
  alive: boolean | null;
  birthPlace: string;
};

export type WizardSnapshot = {
  root: WizardPersonSnapshot | null;
  father: WizardPersonSnapshot | null;
  mother: WizardPersonSnapshot | null;
  paternalGrandfather: WizardPersonSnapshot | null;
  paternalGrandmother: WizardPersonSnapshot | null;
  maternalGrandfather: WizardPersonSnapshot | null;
  maternalGrandmother: WizardPersonSnapshot | null;
};

export const EMPTY_WIZARD_SNAPSHOT: WizardSnapshot = {
  root: null,
  father: null,
  mother: null,
  paternalGrandfather: null,
  paternalGrandmother: null,
  maternalGrandfather: null,
  maternalGrandmother: null,
};

export type WizardStep = "about" | "root" | "parents" | "grandparents" | "discoveries" | "done";

/**
 * Where a refreshed page should resume. Pure DB-truth re-derivation, not
 * a saved cursor: the wizard keeps no client-side progress record, so a
 * step a person deliberately skipped (an unfilled slot) reads exactly
 * like a step nobody has reached yet. That is an accepted trade-off, not
 * a bug — see the wizard's own risk notes.
 */
export function deriveStep(snapshot: WizardSnapshot): WizardStep {
  if (!snapshot.root) return "about";
  if (!snapshot.father || !snapshot.mother) return "parents";
  if (
    !snapshot.paternalGrandfather ||
    !snapshot.paternalGrandmother ||
    !snapshot.maternalGrandfather ||
    !snapshot.maternalGrandmother
  ) {
    return "grandparents";
  }
  return "discoveries";
}

/**
 * Sort up to two parents into father/mother slots by gender. Two X's (or
 * a gender this app doesn't ask about) fill whichever slot is still
 * open, first-seen order — the same "first empty slot" rule the wizard
 * copy promises.
 */
export function slotParents(people: WizardPersonSnapshot[]): {
  father: WizardPersonSnapshot | null;
  mother: WizardPersonSnapshot | null;
} {
  let father: WizardPersonSnapshot | null = null;
  let mother: WizardPersonSnapshot | null = null;
  for (const p of people) {
    if (p.gender === "M" && !father) father = p;
    else if (p.gender === "V" && !mother) mother = p;
  }
  for (const p of people) {
    if (p.gender !== "X") continue;
    if (!father) father = p;
    else if (!mother) mother = p;
  }
  return { father, mother };
}

/** All wizard-created people, oldest generation first — the order the
 *  Discoveries step searches in. */
export function orderedWizardPeople(
  snapshot: WizardSnapshot
): WizardPersonSnapshot[] {
  return [
    snapshot.paternalGrandfather,
    snapshot.paternalGrandmother,
    snapshot.maternalGrandfather,
    snapshot.maternalGrandmother,
    snapshot.father,
    snapshot.mother,
    snapshot.root,
  ].filter((p): p is WizardPersonSnapshot => p !== null);
}
