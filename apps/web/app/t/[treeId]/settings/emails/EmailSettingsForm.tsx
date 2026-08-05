"use client";

import { useState, useTransition } from "react";
import { useT } from "@/lib/i18n/context";
import { treeRoleLabel } from "@/lib/i18n/role-label";
import { PremiumSelect } from "@/components/ui/PremiumSelect";
import {
  TREE_ROLES,
  type TreeEmailSettings,
  type TreeRoleName,
} from "@/lib/digest/tree-email-settings";
import type { DigestFrequency, StoryFrequency } from "@/lib/digest/cadence";
import { saveEmailSettings } from "./actions";

// Two mailings, two identical cards, one Save. They are edited together
// because they are one question — "what does this tree send us" — and
// saved together because they are one row.
//
// The audience is a set of roles rather than a list of people on
// purpose: a family that adds a cousin next month should not have to
// remember to come back here, and a list of names would quietly turn
// into a second membership table that nobody maintains.

interface Props {
  treeId: string;
  initial: TreeEmailSettings;
}

type Status = "idle" | "saved" | "failed";

export function EmailSettingsForm({ treeId, initial }: Props) {
  const t = useT();
  const [digestFrequency, setDigestFrequency] = useState<DigestFrequency>(
    initial.digestFrequency
  );
  const [storyFrequency, setStoryFrequency] = useState<StoryFrequency>(
    initial.storyFrequency
  );
  const [digestRoles, setDigestRoles] = useState<TreeRoleName[]>(
    initial.digestRoles
  );
  const [storyRoles, setStoryRoles] = useState<TreeRoleName[]>(initial.storyRoles);
  const [status, setStatus] = useState<Status>("idle");
  const [message, setMessage] = useState<string>("");
  const [pending, startTransition] = useTransition();

  const digestOptions: Array<{ value: DigestFrequency; label: string }> = [
    { value: "daily", label: t("emailFreqDaily") },
    { value: "weekly", label: t("emailFreqWeekly") },
    { value: "biweekly", label: t("emailFreqBiweekly") },
    { value: "monthly", label: t("emailFreqMonthly") },
    { value: "off", label: t("emailFreqOff") },
  ];
  // No daily story: one story is one model call per tree per locale.
  const storyOptions = digestOptions.filter(
    (o): o is { value: StoryFrequency; label: string } => o.value !== "daily"
  );

  // An empty audience is not a way to say "nobody" — "Off" is, and it is
  // the one that still reads as off when somebody opens this page in a
  // year. Blocked here as well as in the action and the table.
  const rolesInvalid =
    (digestFrequency !== "off" && digestRoles.length === 0) ||
    (storyFrequency !== "off" && storyRoles.length === 0);

  function save() {
    setStatus("idle");
    startTransition(async () => {
      const result = await saveEmailSettings(treeId, {
        digestFrequency,
        storyFrequency,
        // The table requires at least one role even when the mailing is
        // off, so an emptied list is stored as the default audience
        // rather than blocking a save the user reads as unrelated.
        digestRoles: digestRoles.length > 0 ? digestRoles : [...TREE_ROLES],
        storyRoles: storyRoles.length > 0 ? storyRoles : [...TREE_ROLES],
      });
      if (result.ok) {
        setStatus("saved");
        setMessage(t("emailSettingsSaved"));
      } else {
        setStatus("failed");
        setMessage(result.message || t("emailSettingsFailed"));
      }
    });
  }

  return (
    <div className="space-y-6 text-sm">
      <MailingCard
        title={t("emailSettingsDigestTitle")}
        description={t("emailSettingsDigestDesc")}
        frequencyLabel={t("emailSettingsFrequencyLabel")}
        rolesLabel={t("emailSettingsRolesLabel")}
        rolesMin={t("emailSettingsRolesMin")}
        frequency={digestFrequency}
        options={digestOptions}
        onFrequency={(v) => {
          setDigestFrequency(v);
          setStatus("idle");
        }}
        roles={digestRoles}
        onRoles={(next) => {
          setDigestRoles(next);
          setStatus("idle");
        }}
      />

      <MailingCard
        title={t("emailSettingsStoryTitle")}
        description={t("emailSettingsStoryDesc")}
        // The person switching this on is switching it on for everyone
        // else, so the disclosure belongs at the decision as well as in
        // the mail. Same label as the notice at the top of the email.
        notice={{ label: t("storyAiLabel"), body: t("emailSettingsStoryAiNotice") }}
        frequencyLabel={t("emailSettingsFrequencyLabel")}
        rolesLabel={t("emailSettingsRolesLabel")}
        rolesMin={t("emailSettingsRolesMin")}
        frequency={storyFrequency}
        options={storyOptions}
        onFrequency={(v) => {
          setStoryFrequency(v);
          setStatus("idle");
        }}
        roles={storyRoles}
        onRoles={(next) => {
          setStoryRoles(next);
          setStatus("idle");
        }}
      />

      <p className="text-xs text-neutral-500">{t("emailSettingsPersonalNote")}</p>

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={save}
          disabled={pending || rolesInvalid}
          className="rounded bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {pending ? t("emailSettingsSaving") : t("emailSettingsSave")}
        </button>
        {status !== "idle" ? (
          <p
            role="status"
            className={
              status === "saved"
                ? "text-xs text-neutral-600"
                : "text-xs text-red-700"
            }
          >
            {message}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function MailingCard<V extends string>({
  title,
  description,
  notice,
  frequencyLabel,
  rolesLabel,
  rolesMin,
  frequency,
  options,
  onFrequency,
  roles,
  onRoles,
}: {
  title: string;
  description: string;
  /** Disclosure that has to be read before the switch is flipped. */
  notice?: { label: string; body: string };
  frequencyLabel: string;
  rolesLabel: string;
  rolesMin: string;
  frequency: V;
  options: Array<{ value: V; label: string }>;
  onFrequency: (next: V) => void;
  roles: TreeRoleName[];
  onRoles: (next: TreeRoleName[]) => void;
}) {
  const t = useT();
  const off = frequency === "off";

  function toggle(role: TreeRoleName, on: boolean) {
    // Kept in TREE_ROLES order so the stored array reads the same way
    // the checkboxes do.
    onRoles(
      TREE_ROLES.filter((r) =>
        r === role ? on : roles.includes(r)
      ) as TreeRoleName[]
    );
  }

  return (
    <section className="rounded border border-neutral-200 bg-white p-4">
      <h3 className="text-sm font-medium text-neutral-900">{title}</h3>
      <p className="mt-1 text-xs text-neutral-500">{description}</p>

      {/* Amber and bordered, matching the notice at the top of the email
          itself. Not a grey hint among grey hints — this one is the
          thing the reader has to have seen. */}
      {notice ? (
        <div className="mt-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-800">
            {notice.label}
          </p>
          <p className="mt-0.5 text-xs leading-snug text-amber-900">{notice.body}</p>
        </div>
      ) : null}

      <div className="mt-4 flex items-center gap-3">
        <span className="text-xs font-medium uppercase tracking-wide text-neutral-500">
          {frequencyLabel}
        </span>
        <PremiumSelect
          value={frequency}
          onChange={onFrequency}
          options={options}
          ariaLabel={`${title} — ${frequencyLabel}`}
        />
      </div>

      <div className="mt-4">
        <span className="text-xs font-medium uppercase tracking-wide text-neutral-500">
          {rolesLabel}
        </span>
        <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2">
          {TREE_ROLES.map((role) => (
            <label
              key={role}
              className={[
                "flex items-center gap-2",
                // Off is off: the audience stays visible (so it is clear
                // what will resume) but stops being editable.
                off ? "cursor-not-allowed opacity-50" : "cursor-pointer",
              ].join(" ")}
            >
              <input
                type="checkbox"
                checked={roles.includes(role)}
                disabled={off}
                onChange={(e) => toggle(role, e.target.checked)}
                className="h-4 w-4 shrink-0 rounded border-neutral-300 accent-neutral-900"
              />
              <span className="text-sm text-neutral-800">
                {treeRoleLabel(t, role)}
              </span>
            </label>
          ))}
        </div>
        {!off && roles.length === 0 ? (
          <p role="status" className="mt-2 text-xs text-red-700">
            {rolesMin}
          </p>
        ) : null}
      </div>
    </section>
  );
}
