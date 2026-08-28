"use client";

import { useEffect, useRef, useState } from "react";
import { useT } from "@/lib/i18n/context";
import {
  APPLY_MODES,
  PROVIDER_IDS,
  REUNION_FACES,
  REUNION_VOICES,
  allowedModes,
  type ApplyMode,
  type ProviderId,
  type ReunionFace,
  type ReunionVoice,
  type TreeAiSettings,
} from "@/lib/records/ai-settings";
import {
  applyModeAnalogy,
  applyModeDescription,
  applyModeLabel,
  providerLabel,
  reunionFaceLabel,
  reunionVoiceLabel,
} from "@/lib/records/labels";
import { saveAiSettings } from "@/app/t/[treeId]/records/actions";

// The Claude-Code-style mode picker for the chat composer — the popup
// that replaces the old /settings/ai page.
//
// Everyone gets the top section: pick a session working mode, clamped by
// the tree's ceiling exactly the way RecordReviewPanel's own switcher
// already clamps it. Owners/admins get a second section in the same
// popup to move the ceiling itself and choose which outside services may
// be searched, writing through the same `saveAiSettings` action the old
// page used.
//
// This governs record-plan review only — the chat above it always asks
// before writing anything (see AiChatPanel.tsx's module comment), so the
// note under the mode list says that explicitly rather than letting the
// popup imply otherwise.

/** Which paid Weerzien layers this deployment holds a key for. */
export interface ReunionProviderAvailability {
  elevenlabs: boolean;
  did: boolean;
  replicate: boolean;
}

interface Props {
  treeId: string;
  sessionMode: ApplyMode;
  onSessionModeChange: (mode: ApplyMode) => void;
  treeAi: TreeAiSettings;
  onTreeAiSaved: (next: TreeAiSettings) => void;
  isAdmin: boolean;
  configuredProviders: ProviderId[];
  reunionProviders: ReunionProviderAvailability;
}

export function AiModeMenu({
  treeId,
  sessionMode,
  onSessionModeChange,
  treeAi,
  onTreeAiSaved,
  isAdmin,
  configuredProviders,
  reunionProviders,
}: Props) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    // pointerdown: a touch that starts a scroll never synthesizes
    // mousedown, so on phones the menu would stay open over moving
    // content.
    const onDown = (e: PointerEvent) => {
      const node = ref.current;
      if (node && !node.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const modes = allowedModes(treeAi.applyMode);

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="true"
        aria-expanded={open}
        className="flex items-center gap-1 rounded-md border border-neutral-300 bg-white px-2 py-1 text-[11px] font-medium text-neutral-700 transition-colors hover:border-neutral-400 hover:bg-neutral-50"
      >
        {applyModeLabel(sessionMode, t)}
        <svg
          aria-hidden="true"
          viewBox="0 0 10 6"
          fill="currentColor"
          className="h-1.5 w-2.5 text-neutral-400"
        >
          <path d="M0 0h10L5 6z" />
        </svg>
      </button>

      {open ? (
        <div
          role="menu"
          aria-label={t("aiModeMenuLabel")}
          // Capped and scrollable. Unbounded, an admin's full settings
          // stack is taller than the viewport, and because this opens
          // upward (bottom-full) the overflow ran off the TOP of the
          // screen — the mode picker, the thing the menu exists for,
          // was the part that got cut.
          className="absolute bottom-full left-0 z-30 mb-1 max-h-[70vh] w-72 overflow-y-auto overscroll-contain rounded-md border border-neutral-200 bg-white py-2 shadow-lg"
        >
          <div className="px-3 pb-1.5">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
              {t("aiModeMenuLabel")}
            </p>
          </div>
          <ul className="px-1">
            {modes.map((mode) => (
              <li key={mode}>
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={mode === sessionMode}
                  onClick={() => onSessionModeChange(mode)}
                  className={[
                    "flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left transition-colors",
                    mode === sessionMode ? "bg-neutral-100" : "hover:bg-neutral-50",
                  ].join(" ")}
                >
                  <span className="mt-0.5 w-3.5 shrink-0 text-[12px] text-neutral-900">
                    {mode === sessionMode ? "✓" : ""}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[13px] text-neutral-900">
                      {applyModeLabel(mode, t)}
                      <span className="ml-1.5 text-[11px] text-neutral-400">
                        {applyModeAnalogy(mode, t)}
                      </span>
                    </span>
                    {/* Only the chosen mode explains itself. Three
                        descriptions stacked is most of what made this
                        menu a wall of text, and the two you did not
                        pick are the two you did not ask about. */}
                    {mode === sessionMode ? (
                      <span className="block text-[11px] leading-snug text-neutral-500">
                        {applyModeDescription(mode, t)}
                      </span>
                    ) : null}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {/* Everything below is tree-wide configuration an owner sets
              once, not the per-session choice this menu is opened for —
              so it starts closed. `aiModeSessionNote` used to sit here
              too and said the same thing as recSettingsCeiling inside. */}
          {isAdmin ? (
            <details className="mt-1 border-t border-neutral-100 pt-1.5">
              <summary className="cursor-pointer px-3 text-[11px] font-semibold uppercase tracking-wide text-neutral-500 hover:text-neutral-700">
                {t("aiTreeSettingsSummary")}
              </summary>
              <AdminSection
                treeId={treeId}
                treeAi={treeAi}
                onTreeAiSaved={onTreeAiSaved}
                configuredProviders={configuredProviders}
                reunionProviders={reunionProviders}
              />
            </details>
          ) : (
            <p className="px-3 pt-1 text-[11px] leading-snug text-neutral-400">
              {t("aiModeSessionNote")}
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}

function AdminSection({
  treeId,
  treeAi,
  onTreeAiSaved,
  configuredProviders,
  reunionProviders,
}: {
  treeId: string;
  treeAi: TreeAiSettings;
  onTreeAiSaved: (next: TreeAiSettings) => void;
  configuredProviders: ProviderId[];
  reunionProviders: ReunionProviderAvailability;
}) {
  const t = useT();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  async function save(next: TreeAiSettings) {
    setFailed(null);
    setPending(true);
    const previous = treeAi;
    onTreeAiSaved(next);
    const result = await saveAiSettings(treeId, {
      applyMode: next.applyMode,
      enabledProviders: next.enabledProviders,
      hintsEnabled: next.hintsEnabled,
      reunionEnabled: next.reunionEnabled,
      reunionVoice: next.reunionVoice,
      reunionFace: next.reunionFace,
      colorizeEnabled: next.colorizeEnabled,
    });
    setPending(false);
    if (!result.ok) {
      onTreeAiSaved(previous);
      setFailed(result.message || t("recSettingsFailed"));
    }
  }

  return (
    <div className="mt-1 border-t border-neutral-100 pt-2">
      <div className="px-3">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
          {t("recSettingsModeTitle")}
        </p>
        <p className="mt-0.5 text-[11px] text-neutral-500">{t("recSettingsCeiling")}</p>
      </div>
      <div className="mt-1.5 space-y-1 px-3">
        {APPLY_MODES.map((mode) => (
          <label key={mode} className="flex cursor-pointer items-start gap-2 py-0.5">
            <input
              type="radio"
              name="ai-mode-ceiling"
              checked={treeAi.applyMode === mode}
              onChange={() => void save({ ...treeAi, applyMode: mode })}
              disabled={pending}
              className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-neutral-900"
            />
            <span className="min-w-0 text-[12px] text-neutral-800">
              {applyModeLabel(mode, t)}
              <span className="ml-1.5 text-[11px] text-neutral-400">
                {applyModeAnalogy(mode, t)}
              </span>
            </span>
          </label>
        ))}
      </div>

      {treeAi.applyMode === "auto" ? (
        <div className="mx-3 mt-2 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1.5">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-amber-800">
            {t("recSettingsAutoWarnLabel")}
          </p>
          <p className="mt-0.5 text-[11px] leading-snug text-amber-900">
            {t("recSettingsAutoWarnBody")}
          </p>
        </div>
      ) : null}

      <div className="mt-3 border-t border-neutral-100 px-3 pt-2">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
          {t("recSettingsProvidersTitle")}
        </p>
        <div className="mt-1.5 space-y-1">
          {PROVIDER_IDS.map((id) => {
            // websearch needs no key of its own, so it is always offerable —
            // same rule the old settings form used.
            const available = id === "websearch" || configuredProviders.includes(id);
            const checked = treeAi.enabledProviders.includes(id);
            return (
              <label
                key={id}
                className={[
                  "flex items-start gap-2 py-0.5",
                  available ? "cursor-pointer" : "cursor-not-allowed opacity-50",
                ].join(" ")}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={!available || pending}
                  onChange={(e) => {
                    const nextProviders = e.target.checked
                      ? PROVIDER_IDS.filter(
                          (p) => p === id || treeAi.enabledProviders.includes(p)
                        )
                      : treeAi.enabledProviders.filter((p) => p !== id);
                    void save({ ...treeAi, enabledProviders: nextProviders });
                  }}
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-neutral-300 accent-neutral-900"
                />
                <span className="min-w-0 text-[12px] text-neutral-800">
                  {providerLabel(id, t)}
                  {!available ? (
                    <span className="ml-1 text-[11px] text-neutral-400">
                      ({t("recProviderNoKey")})
                    </span>
                  ) : null}
                </span>
              </label>
            );
          })}
        </div>
      </div>

      <div className="mt-3 border-t border-neutral-100 px-3 pt-2">
        <label className="flex cursor-pointer items-start gap-2 py-0.5">
          <input
            type="checkbox"
            checked={treeAi.hintsEnabled}
            disabled={pending}
            onChange={(e) => void save({ ...treeAi, hintsEnabled: e.target.checked })}
            className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-neutral-300 accent-neutral-900"
          />
          <span className="min-w-0 text-[12px] text-neutral-800">
            {t("aiHintsToggleLabel")}
            <span className="block text-[11px] leading-snug text-neutral-500">
              {t("aiHintsToggleHelp")}
            </span>
          </span>
        </label>
      </div>

      <div className="mt-3 border-t border-neutral-100 px-3 pt-2">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
          {t("recReunionGroup")}
        </p>

        <label className="mt-1.5 flex cursor-pointer items-start gap-2 py-0.5">
          <input
            type="checkbox"
            checked={treeAi.reunionEnabled}
            disabled={pending}
            onChange={(e) => void save({ ...treeAi, reunionEnabled: e.target.checked })}
            className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-neutral-300 accent-neutral-900"
          />
          <span className="min-w-0 text-[12px] text-neutral-800">
            {t("recReunionEnable")}
            <span className="block text-[11px] leading-snug text-neutral-500">
              {t("recReunionEnableHelp")}
            </span>
          </span>
        </label>

        {/* The three rows below all spend money at somebody else's
            service, so they are hidden entirely while the feature is off
            — an owner who has not turned Weerzien on has no decision to
            make about which voice it uses. */}
        {treeAi.reunionEnabled ? (
          <>
            <fieldset className="mt-2">
              <legend className="text-[11px] text-neutral-500">
                {t("recReunionVoiceTitle")}
              </legend>
              <div className="mt-1 space-y-0.5">
                {REUNION_VOICES.map((voice) => {
                  const external = voice === "elevenlabs";
                  const available = !external || reunionProviders.elevenlabs;
                  return (
                    <label
                      key={voice}
                      className={[
                        "flex items-start gap-2 py-0.5",
                        available ? "cursor-pointer" : "cursor-not-allowed opacity-50",
                      ].join(" ")}
                    >
                      <input
                        type="radio"
                        name="reunion-voice"
                        checked={treeAi.reunionVoice === voice}
                        disabled={!available || pending}
                        onChange={() =>
                          void save({ ...treeAi, reunionVoice: voice as ReunionVoice })
                        }
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-neutral-900"
                      />
                      <span className="min-w-0 text-[12px] text-neutral-800">
                        {reunionVoiceLabel(voice, t)}
                        {!available ? (
                          <span className="ml-1 text-[11px] text-neutral-400">
                            ({t("recProviderNoKey")})
                          </span>
                        ) : null}
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>

            <fieldset className="mt-2">
              <legend className="text-[11px] text-neutral-500">
                {t("recReunionFaceTitle")}
              </legend>
              <div className="mt-1 space-y-0.5">
                {REUNION_FACES.map((face) => {
                  const available = face !== "stream" || reunionProviders.did;
                  return (
                    <label
                      key={face}
                      className={[
                        "flex items-start gap-2 py-0.5",
                        available ? "cursor-pointer" : "cursor-not-allowed opacity-50",
                      ].join(" ")}
                    >
                      <input
                        type="radio"
                        name="reunion-face"
                        checked={treeAi.reunionFace === face}
                        disabled={!available || pending}
                        onChange={() =>
                          void save({ ...treeAi, reunionFace: face as ReunionFace })
                        }
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-neutral-900"
                      />
                      <span className="min-w-0 text-[12px] text-neutral-800">
                        {reunionFaceLabel(face, t)}
                        {!available ? (
                          <span className="ml-1 text-[11px] text-neutral-400">
                            ({t("recProviderNoKey")})
                          </span>
                        ) : null}
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          </>
        ) : null}

        <label
          className={[
            "mt-2 flex items-start gap-2 py-0.5",
            reunionProviders.replicate
              ? "cursor-pointer"
              : "cursor-not-allowed opacity-50",
          ].join(" ")}
        >
          <input
            type="checkbox"
            checked={treeAi.colorizeEnabled}
            disabled={!reunionProviders.replicate || pending}
            onChange={(e) => void save({ ...treeAi, colorizeEnabled: e.target.checked })}
            className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-neutral-300 accent-neutral-900"
          />
          <span className="min-w-0 text-[12px] text-neutral-800">
            {t("recColorizeLabel")}
            {!reunionProviders.replicate ? (
              <span className="ml-1 text-[11px] text-neutral-400">
                ({t("recProviderNoKey")})
              </span>
            ) : null}
            <span className="block text-[11px] leading-snug text-neutral-500">
              {t("recColorizeHelp")}
            </span>
          </span>
        </label>

        <p className="mt-2 text-[11px] leading-snug text-neutral-400">
          {t("recReunionExternalNote")}
        </p>
      </div>

      {failed ? (
        <p role="status" className="mx-3 mt-2 text-[11px] text-red-700">
          {failed}
        </p>
      ) : null}
    </div>
  );
}
