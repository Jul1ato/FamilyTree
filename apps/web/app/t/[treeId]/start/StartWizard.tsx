"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useT } from "@/lib/i18n/context";
import type { ApplyMode } from "@/lib/records/ai-settings";
import { createHomePerson, addWizardParent } from "./actions";
import { PersonQuickForm, type PersonDraft } from "./PersonQuickForm";
import { PedigreePreview, type ActiveSlot } from "./PedigreePreview";
import { DiscoveryStep } from "./DiscoveryStep";
import {
  deriveStep,
  orderedWizardPeople,
  type WizardSnapshot,
  type WizardStep,
  type WizardPersonSnapshot,
} from "./wizard-types";

type ParentSlot = "father" | "mother";
type GrandparentSlot =
  | "paternalGrandfather"
  | "paternalGrandmother"
  | "maternalGrandfather"
  | "maternalGrandmother";

const PARENT_SLOTS: ParentSlot[] = ["father", "mother"];
const GRANDPARENT_SLOTS: GrandparentSlot[] = [
  "paternalGrandfather",
  "paternalGrandmother",
  "maternalGrandfather",
  "maternalGrandmother",
];
const GRANDPARENT_ANCHOR: Record<GrandparentSlot, ParentSlot> = {
  paternalGrandfather: "father",
  paternalGrandmother: "father",
  maternalGrandfather: "mother",
  maternalGrandmother: "mother",
};

function nextParentSlot(snapshot: WizardSnapshot, skipped: Set<string>): ParentSlot | null {
  return PARENT_SLOTS.find((slot) => !snapshot[slot] && !skipped.has(slot)) ?? null;
}

function nextGrandparentSlot(
  snapshot: WizardSnapshot,
  skipped: Set<string>
): GrandparentSlot | null {
  return (
    GRANDPARENT_SLOTS.find((slot) => {
      const anchor = snapshot[GRANDPARENT_ANCHOR[slot]];
      return anchor && !snapshot[slot] && !skipped.has(slot);
    }) ?? null
  );
}

function toPreviewPerson(p: WizardPersonSnapshot | PersonDraft | null) {
  if (!p) return null;
  return { firstName: p.firstName, surname: p.surname, birthDateRaw: p.birthDateRaw };
}

export function StartWizard({
  treeId,
  initialSnapshot,
  discoveryConfigured,
  modeCeiling,
}: {
  treeId: string;
  initialSnapshot: WizardSnapshot;
  /** aiConfigured() AND at least one provider resolved — the parts of
   *  eligibility known without waiting to see who turns out deceased. */
  discoveryConfigured: boolean;
  modeCeiling: ApplyMode;
}) {
  const t = useT();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<WizardSnapshot>(initialSnapshot);
  const [step, setStep] = useState<WizardStep>(() => deriveStep(initialSnapshot));
  const [subject, setSubject] = useState<"self" | "other">("self");
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [liveDraft, setLiveDraft] = useState<PersonDraft | null>(null);

  const parentCursor = useMemo(() => nextParentSlot(snapshot, skipped), [snapshot, skipped]);
  const grandparentCursor = useMemo(
    () => nextGrandparentSlot(snapshot, skipped),
    [snapshot, skipped]
  );

  const eligiblePeople = useMemo(
    () => orderedWizardPeople(snapshot).filter((p) => p.alive === false),
    [snapshot]
  );
  const runDiscoveries = discoveryConfigured && eligiblePeople.length > 0;

  // Both live off the same "is there anywhere left to go" check as the
  // step after them, so skipping every slot in a step (e.g. both
  // parents) can never strand the wizard on a step with an unreachable
  // form and no cursor to submit or skip.
  function advanceFromParents(fromSnapshot: WizardSnapshot, fromSkipped: Set<string>) {
    const next = nextParentSlot(fromSnapshot, fromSkipped);
    if (next) {
      setStep("parents");
      return;
    }
    advanceFromGrandparents(fromSnapshot, fromSkipped);
  }

  function advanceFromGrandparents(fromSnapshot: WizardSnapshot, fromSkipped: Set<string>) {
    const next = nextGrandparentSlot(fromSnapshot, fromSkipped);
    if (next) {
      setStep("grandparents");
      return;
    }
    // Recomputed from fromSnapshot rather than the closed-over
    // eligiblePeople/runDiscoveries: those are memoized off the render
    // that's still in flight when a step's last submit calls this, and
    // the person that submit just added is exactly the one whose
    // alive===false could be what makes this run eligible.
    const eligibleNow = orderedWizardPeople(fromSnapshot).some((p) => p.alive === false);
    setStep(discoveryConfigured && eligibleNow ? "discoveries" : "done");
  }

  function submitRoot(draft: PersonDraft) {
    setError(null);
    startTransition(async () => {
      const result = await createHomePerson(treeId, draft);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setSnapshot((prev) => ({ ...prev, root: { id: result.personId, ...draft } }));
      setLiveDraft(null);
      setStep("parents");
    });
  }

  function submitParent(slot: ParentSlot, draft: PersonDraft) {
    if (!snapshot.root) return;
    setError(null);
    startTransition(async () => {
      const result = await addWizardParent(treeId, snapshot.root!.id, draft);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      const nextSnapshot = { ...snapshot, [slot]: { id: result.personId, ...draft } };
      setSnapshot(nextSnapshot);
      setLiveDraft(null);
      advanceFromParents(nextSnapshot, skipped);
    });
  }

  function submitGrandparent(slot: GrandparentSlot, draft: PersonDraft) {
    const anchor = snapshot[GRANDPARENT_ANCHOR[slot]];
    if (!anchor) return;
    setError(null);
    startTransition(async () => {
      const result = await addWizardParent(treeId, anchor.id, draft);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      const nextSnapshot = { ...snapshot, [slot]: { id: result.personId, ...draft } };
      setSnapshot(nextSnapshot);
      setLiveDraft(null);
      advanceFromGrandparents(nextSnapshot, skipped);
    });
  }

  function skipCurrent() {
    setError(null);
    setLiveDraft(null);
    if (step === "parents" && parentCursor) {
      const nextSkipped = new Set(skipped).add(parentCursor);
      setSkipped(nextSkipped);
      advanceFromParents(snapshot, nextSkipped);
      return;
    }
    if (step === "grandparents" && grandparentCursor) {
      const nextSkipped = new Set(skipped).add(grandparentCursor);
      setSkipped(nextSkipped);
      advanceFromGrandparents(snapshot, nextSkipped);
    }
  }

  const totalSteps = runDiscoveries ? 5 : 4;
  const stepIndex =
    step === "about"
      ? 1
      : step === "root"
        ? 1
        : step === "parents"
          ? 2
          : step === "grandparents"
            ? 3
            : step === "discoveries"
              ? 4
              : totalSteps;

  const skippedParentLabel = (side: "father" | "mother") =>
    !snapshot[side] ? t(side === "father" ? "wizardFatherLabel" : "wizardMotherLabel") : null;

  return (
    <div className="mx-auto max-w-5xl p-6">
      {step !== "done" ? (
        <p className="mb-4 text-xs uppercase tracking-wide text-neutral-500">
          {t("wizardStepLabel", { current: stepIndex, total: totalSteps })}
        </p>
      ) : null}

      <div className="flex flex-wrap items-start gap-8">
        <div className="min-w-0 flex-1 basis-96">
          {step === "about" ? (
            <div className="space-y-4 rounded border border-neutral-200 bg-white p-4">
              <h2 className="text-lg font-semibold text-neutral-900">{t("wizardAboutTitle")}</h2>
              <p className="text-sm text-neutral-600">{t("wizardAboutHelp")}</p>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setSubject("self");
                    setStep("root");
                  }}
                  className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800"
                >
                  {t("wizardAboutMyself")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSubject("other");
                    setStep("root");
                  }}
                  className="rounded-md border border-neutral-300 bg-white px-4 py-2 text-sm font-medium text-neutral-800 hover:bg-neutral-50"
                >
                  {t("wizardAboutSomeoneElse")}
                </button>
              </div>
            </div>
          ) : null}

          {step === "root" ? (
            <PersonQuickForm
              key="root"
              title={subject === "self" ? t("wizardRootTitleSelf") : t("wizardRootTitleOther")}
              pending={pending}
              error={error}
              onSubmit={submitRoot}
              onSkip={() => router.push(`/t/${treeId}`)}
              onDraftChange={setLiveDraft}
            />
          ) : null}

          {step === "parents" && parentCursor ? (
            <PersonQuickForm
              key={`parent-${parentCursor}`}
              title={
                parentCursor === "father"
                  ? t("wizardFatherLabel")
                  : t("wizardMotherLabel")
              }
              lockGender={parentCursor === "father" ? "M" : "V"}
              initialSurname={parentCursor === "father" ? (snapshot.root?.surname ?? "") : ""}
              pending={pending}
              error={error}
              onSubmit={(draft) => submitParent(parentCursor, draft)}
              onSkip={skipCurrent}
              onDraftChange={setLiveDraft}
            />
          ) : null}

          {step === "grandparents" && grandparentCursor ? (
            <div className="space-y-3">
              {skippedParentLabel("father") || skippedParentLabel("mother") ? (
                <p className="text-xs text-neutral-500">
                  {!snapshot.father
                    ? t("wizardGrandparentsSideSkipped", { parent: t("wizardFatherLabel") })
                    : null}
                  {!snapshot.mother
                    ? t("wizardGrandparentsSideSkipped", { parent: t("wizardMotherLabel") })
                    : null}
                </p>
              ) : null}
              <PersonQuickForm
                key={`grandparent-${grandparentCursor}`}
                title={t(
                  grandparentCursor === "paternalGrandfather"
                    ? "wizardFathersFather"
                    : grandparentCursor === "paternalGrandmother"
                      ? "wizardFathersMother"
                      : grandparentCursor === "maternalGrandfather"
                        ? "wizardMothersFather"
                        : "wizardMothersMother"
                )}
                lockGender={
                  grandparentCursor === "paternalGrandfather" ||
                  grandparentCursor === "maternalGrandfather"
                    ? "M"
                    : "V"
                }
                initialSurname={
                  grandparentCursor === "paternalGrandfather" ||
                  grandparentCursor === "paternalGrandmother"
                    ? (snapshot.father?.surname ?? "")
                    : ""
                }
                pending={pending}
                error={error}
                onSubmit={(draft) => submitGrandparent(grandparentCursor, draft)}
                onSkip={skipCurrent}
                onDraftChange={setLiveDraft}
              />
            </div>
          ) : null}

          {step === "discoveries" ? (
            <DiscoveryStep
              treeId={treeId}
              people={eligiblePeople}
              modeCeiling={modeCeiling}
              onContinue={() => setStep("done")}
            />
          ) : null}

          {step === "done" ? (
            <div className="space-y-4 rounded border border-neutral-200 bg-white p-6 text-center">
              <h2 className="text-lg font-semibold text-neutral-900">{t("wizardDoneTitle")}</h2>
              <p className="text-sm text-neutral-600">
                {t("wizardDoneSummary", { count: orderedWizardPeople(snapshot).length })}
              </p>
              <button
                type="button"
                onClick={() => router.push(`/t/${treeId}/tree-v6/${snapshot.root!.id}`)}
                className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800"
              >
                {t("wizardOpenTree")}
              </button>
            </div>
          ) : null}

          {snapshot.root && step !== "done" && step !== "discoveries" ? (
            <button
              type="button"
              onClick={() => router.push(`/t/${treeId}/tree-v6/${snapshot.root!.id}`)}
              className="mt-3 text-xs text-neutral-500 underline"
            >
              {t("wizardDoLater")}
            </button>
          ) : null}
        </div>

        {step !== "done" ? (
          <div className="w-full shrink-0 sm:w-auto">
            <PedigreePreview
              root={toPreviewPerson(activeSlotValue(snapshot, liveDraft, "root", step))}
              father={toPreviewPerson(activeSlotValue(snapshot, liveDraft, "father", step, parentCursor))}
              mother={toPreviewPerson(activeSlotValue(snapshot, liveDraft, "mother", step, parentCursor))}
              paternalGrandfather={toPreviewPerson(
                activeSlotValue(snapshot, liveDraft, "paternalGrandfather", step, null, grandparentCursor)
              )}
              paternalGrandmother={toPreviewPerson(
                activeSlotValue(snapshot, liveDraft, "paternalGrandmother", step, null, grandparentCursor)
              )}
              maternalGrandfather={toPreviewPerson(
                activeSlotValue(snapshot, liveDraft, "maternalGrandfather", step, null, grandparentCursor)
              )}
              maternalGrandmother={toPreviewPerson(
                activeSlotValue(snapshot, liveDraft, "maternalGrandmother", step, null, grandparentCursor)
              )}
              activeSlot={currentActiveSlot(step, parentCursor, grandparentCursor)}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}

function currentActiveSlot(
  step: WizardStep,
  parentCursor: ParentSlot | null,
  grandparentCursor: GrandparentSlot | null
): ActiveSlot {
  if (step === "root") return "root";
  if (step === "parents") return parentCursor;
  if (step === "grandparents") return grandparentCursor;
  return null;
}

/** The slot's committed value, unless it's the one currently being
 *  typed into — then the live draft, so the preview updates as the
 *  person fills in the form instead of only once they submit it. */
function activeSlotValue(
  snapshot: WizardSnapshot,
  liveDraft: PersonDraft | null,
  slot: keyof WizardSnapshot,
  step: WizardStep,
  parentCursor?: ParentSlot | null,
  grandparentCursor?: GrandparentSlot | null
): WizardPersonSnapshot | PersonDraft | null {
  const isActive =
    (step === "root" && slot === "root") ||
    (step === "parents" && slot === parentCursor) ||
    (step === "grandparents" && slot === grandparentCursor);
  if (isActive && liveDraft) return liveDraft;
  return snapshot[slot];
}
