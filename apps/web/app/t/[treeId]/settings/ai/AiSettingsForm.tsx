"use client";

import { useState, useTransition } from "react";
import { useT } from "@/lib/i18n/context";
import {
  APPLY_MODES,
  PROVIDER_IDS,
  type ApplyMode,
  type ProviderId,
  type TreeAiSettings,
} from "@/lib/records/ai-settings";
import {
  applyModeAnalogy,
  applyModeDescription,
  applyModeLabel,
  providerLabel,
} from "@/lib/records/labels";
import { saveAiSettings } from "./actions";

// Two decisions, one row.
//
// The apply mode is the interesting one, and it is deliberately explained
// by analogy: every person likely to be reading this page has used Claude
// Code, and "manual approve / plan mode / bypass permissions" lands in one
// sentence where "confirm_each / review / auto" needs a paragraph.
//
// What the page has to make unmissable is that this value is a CEILING,
// not an instruction. Choosing "Apply automatically" does not make the AI
// write things; it makes the option available to reviewers, who each
// start there and can drop to something more careful for their own
// session. Nobody can go the other way.

interface Props {
  treeId: string;
  initial: TreeAiSettings;
  /** Providers whose key is actually set on this deployment. */
  configured: ProviderId[];
}

type Status = "idle" | "saved" | "failed";

export function AiSettingsForm({ treeId, initial, configured }: Props) {
  const t = useT();
  const [applyMode, setApplyMode] = useState<ApplyMode>(initial.applyMode);
  const [providers, setProviders] = useState<ProviderId[]>(initial.enabledProviders);
  const [status, setStatus] = useState<Status>("idle");
  const [message, setMessage] = useState("");
  const [pending, startTransition] = useTransition();

  function save() {
    setStatus("idle");
    startTransition(async () => {
      const result = await saveAiSettings(treeId, {
        applyMode,
        enabledProviders: providers,
      });
      if (result.ok) {
        setStatus("saved");
        setMessage(t("recSettingsSaved"));
      } else {
        setStatus("failed");
        setMessage(result.message || t("recSettingsFailed"));
      }
    });
  }

  return (
    <div className="space-y-6 text-sm">
      <section className="rounded border border-neutral-200 bg-white p-4">
        <h3 className="text-sm font-medium text-neutral-900">{t("recSettingsModeTitle")}</h3>
        <p className="mt-1 text-xs text-neutral-500">{t("recSettingsModeDesc")}</p>

        <div className="mt-4 space-y-3">
          {APPLY_MODES.map((mode) => (
            <label key={mode} className="flex cursor-pointer items-start gap-2.5">
              <input
                type="radio"
                name="applyMode"
                checked={applyMode === mode}
                onChange={() => {
                  setApplyMode(mode);
                  setStatus("idle");
                }}
                className="mt-0.5 h-4 w-4 shrink-0 accent-neutral-900"
              />
              <span className="min-w-0">
                <span className="block text-sm text-neutral-900">
                  {applyModeLabel(mode, t)}
                  <span className="ml-2 text-xs text-neutral-400">
                    {applyModeAnalogy(mode, t)}
                  </span>
                </span>
                <span className="block text-xs text-neutral-500">
                  {applyModeDescription(mode, t)}
                </span>
              </span>
            </label>
          ))}
        </div>

        {/* Amber and bordered, like the story notice on the email page:
            this is the sentence somebody has to have read before they
            leave the page on "auto". */}
        {applyMode === "auto" ? (
          <div className="mt-4 rounded-md border border-amber-300 bg-amber-50 px-3 py-2">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-800">
              {t("recSettingsAutoWarnLabel")}
            </p>
            <p className="mt-0.5 text-xs leading-snug text-amber-900">
              {t("recSettingsAutoWarnBody")}
            </p>
          </div>
        ) : null}

        <p className="mt-3 text-xs text-neutral-500">{t("recSettingsCeiling")}</p>
      </section>

      <section className="rounded border border-neutral-200 bg-white p-4">
        <h3 className="text-sm font-medium text-neutral-900">
          {t("recSettingsProvidersTitle")}
        </h3>
        <p className="mt-1 text-xs text-neutral-500">{t("recSettingsProvidersDesc")}</p>

        <div className="mt-4 space-y-2">
          {PROVIDER_IDS.map((id) => {
            // websearch needs no key of its own — it rides on the model's
            // server-side search tool — so it is always offerable.
            const available = id === "websearch" || configured.includes(id);
            return (
              <label
                key={id}
                className={[
                  "flex items-start gap-2.5",
                  available ? "cursor-pointer" : "cursor-not-allowed opacity-50",
                ].join(" ")}
              >
                <input
                  type="checkbox"
                  checked={providers.includes(id)}
                  disabled={!available}
                  onChange={(e) => {
                    setProviders((prev) =>
                      e.target.checked
                        ? PROVIDER_IDS.filter((p) => p === id || prev.includes(p))
                        : prev.filter((p) => p !== id)
                    );
                    setStatus("idle");
                  }}
                  className="mt-0.5 h-4 w-4 shrink-0 rounded border-neutral-300 accent-neutral-900"
                />
                <span className="min-w-0">
                  <span className="block text-sm text-neutral-900">
                    {providerLabel(id, t)}
                  </span>
                  <span className="block text-xs text-neutral-500">
                    {t(
                      id === "openarch"
                        ? "recProviderOpenarchDesc"
                        : id === "wikitree"
                          ? "recProviderWikitreeDesc"
                          : "recProviderWebsearchDesc"
                    )}
                    {!available ? ` — ${t("recProviderNoKey")}` : ""}
                  </span>
                </span>
              </label>
            );
          })}
        </div>

        <p className="mt-3 text-xs text-neutral-500">{t("recSettingsPrivacyNote")}</p>
      </section>

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={save}
          disabled={pending}
          className="rounded bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {pending ? t("emailSettingsSaving") : t("emailSettingsSave")}
        </button>
        {status !== "idle" ? (
          <p
            role="status"
            className={
              status === "saved" ? "text-xs text-neutral-600" : "text-xs text-red-700"
            }
          >
            {message}
          </p>
        ) : null}
      </div>
    </div>
  );
}
