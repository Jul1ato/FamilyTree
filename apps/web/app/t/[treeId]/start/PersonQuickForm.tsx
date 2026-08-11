"use client";

import { useState } from "react";
import { useT } from "@/lib/i18n/context";
import DateInput from "@/components/tree/DateInput";
import { Switch } from "@/components/ui/Switch";

export type PersonDraft = {
  firstName: string;
  surname: string;
  gender: "M" | "V" | "X";
  birthDateRaw: string;
  deathDateRaw: string;
  alive: boolean | null;
  birthPlace: string;
};

export function emptyDraft(overrides: Partial<PersonDraft> = {}): PersonDraft {
  return {
    firstName: "",
    surname: "",
    gender: "X",
    birthDateRaw: "",
    deathDateRaw: "",
    alive: true,
    birthPlace: "",
    ...overrides,
  };
}

const inputCls =
  "w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm outline-none focus:border-neutral-400 focus:ring-2 focus:ring-neutral-200";
const labelCls = "mb-1 block text-xs font-medium uppercase tracking-wide text-neutral-500";

/** Reused for the root, each parent, and each grandparent — the only
 *  thing that changes between them is the title, whether gender is
 *  locked to a slot, and what the child gets linked as. */
export function PersonQuickForm({
  title,
  lockGender,
  initialSurname = "",
  pending,
  error,
  onSubmit,
  onSkip,
  onDraftChange,
}: {
  title: string;
  lockGender?: "M" | "V";
  initialSurname?: string;
  pending: boolean;
  error: string | null;
  onSubmit: (draft: PersonDraft) => void;
  onSkip: () => void;
  onDraftChange?: (draft: PersonDraft) => void;
}) {
  const t = useT();
  const [draft, setDraft] = useState<PersonDraft>(() =>
    emptyDraft({ surname: initialSurname, gender: lockGender ?? "X" })
  );

  function update(patch: Partial<PersonDraft>) {
    const next = { ...draft, ...patch };
    setDraft(next);
    onDraftChange?.(next);
  }

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    onSubmit(draft);
  }

  return (
    <form onSubmit={submit} className="space-y-4 rounded border border-neutral-200 bg-white p-4">
      <h3 className="text-sm font-semibold text-neutral-900">{title}</h3>

      <label className="block">
        <span className={labelCls}>{t("firstName")}</span>
        <input
          required
          autoFocus
          value={draft.firstName}
          onChange={(e) => update({ firstName: e.target.value })}
          className={inputCls}
        />
      </label>
      <label className="block">
        <span className={labelCls}>{t("surname")}</span>
        <input
          value={draft.surname}
          onChange={(e) => update({ surname: e.target.value })}
          className={inputCls}
        />
      </label>
      {!lockGender ? (
        <label className="block">
          <span className={labelCls}>{t("genderLabel")}</span>
          <select
            value={draft.gender}
            onChange={(e) => update({ gender: e.target.value as PersonDraft["gender"] })}
            className={inputCls}
          >
            <option value="M">{t("genderMaleOption")}</option>
            <option value="V">{t("genderFemaleOption")}</option>
            <option value="X">{t("genderUnknownOption")}</option>
          </select>
        </label>
      ) : null}

      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className={labelCls}>
            {t("wizardBirthDateLabel")} · {t("wizardOptionalHint")}
          </span>
          <DateInput
            value={draft.birthDateRaw}
            onChange={(iso) => update({ birthDateRaw: iso })}
            ariaLabel={t("wizardBirthDateLabel")}
          />
        </label>
        <label className="block">
          <span className={labelCls}>
            {t("wizardBirthPlaceLabel")} · {t("wizardOptionalHint")}
          </span>
          <input
            value={draft.birthPlace}
            onChange={(e) => update({ birthPlace: e.target.value })}
            className={inputCls}
          />
        </label>
      </div>
      <p className="text-xs text-neutral-500">{t("wizardWhyWeAsk")}</p>

      <div className="flex items-center justify-between rounded-md border border-neutral-200 bg-neutral-50 px-3 py-2">
        <span className="text-sm text-neutral-800">{t("wizardLivingLabel")}</span>
        <Switch
          checked={draft.alive === true}
          onChange={(checked) =>
            update({ alive: checked, deathDateRaw: checked ? "" : draft.deathDateRaw })
          }
          ariaLabel={t("wizardLivingLabel")}
        />
      </div>
      {draft.alive !== true ? (
        <label className="block">
          <span className={labelCls}>
            {t("wizardDeathDateLabel")} · {t("wizardOptionalHint")}
          </span>
          <DateInput
            value={draft.deathDateRaw}
            onChange={(iso) => update({ deathDateRaw: iso, alive: iso.trim() ? false : draft.alive })}
            ariaLabel={t("wizardDeathDateLabel")}
          />
        </label>
      ) : null}

      {error ? (
        <div className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {error}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800 disabled:cursor-not-allowed disabled:bg-neutral-300"
        >
          {pending ? t("saving") : t("wizardContinue")}
        </button>
        <button
          type="button"
          onClick={onSkip}
          disabled={pending}
          className="text-sm text-neutral-500 underline hover:text-neutral-900 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {t("wizardSkipPerson")}
        </button>
      </div>
    </form>
  );
}
