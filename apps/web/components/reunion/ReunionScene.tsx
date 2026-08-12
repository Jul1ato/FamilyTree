"use client";

import { useEffect, useRef, useState } from "react";
import { useT } from "@/lib/i18n/context";
import type { ReunionPhotoRef } from "@/lib/ai/reunion";
import { LivingPortrait } from "./LivingPortrait";
import { PhotoDrift } from "./PhotoDrift";
import type { ReunionEntry } from "./useReunionChat";

// The scene: a stage, a ribbon that never goes away, a transcript and one
// line to type in — rendered as a body inside the shell's card.
//
// The layout is the Ask-AI chat panel's, deliberately and almost
// literally: same bubble shapes, same amber disclosure block, same error
// treatment, same composer, same send button. Somebody who has used the
// chat panel already knows how to use this, and the family never has to
// wonder why the page about their grandmother looks like a different
// piece of software.
//
// The stage at the top is the one part that stays dark, and that is a
// framing decision rather than a leftover: a photograph wants a dark mat,
// and bounding the darkness to the frame is what makes it read as a
// portrait hanging in the app instead of a theme applied over it.

const MAX_MESSAGE_CHARS = 4000;

export function ReunionScene({
  name,
  portraitSrc,
  colorSrc,
  entries,
  busy,
  errorText,
  speaking,
  onSend,
  onRetry,
  faceOverlay,
  toolbar,
}: {
  name: string;
  portraitSrc: string | null;
  colorSrc: string | null;
  entries: ReunionEntry[];
  busy: boolean;
  /** Already localised; null when the last turn went fine. */
  errorText: string | null;
  speaking: boolean;
  onSend: (text: string) => void;
  onRetry: () => void;
  /** The streaming face (Phase C), painted over the still portrait. */
  faceOverlay?: React.ReactNode;
  /** Voice/face controls, injected so the scene stays layer-agnostic. */
  toolbar?: React.ReactNode;
}) {
  const t = useT();
  const [draft, setDraft] = useState("");
  const [dismissed, setDismissed] = useState<string[]>([]);
  const logRef = useRef<HTMLDivElement>(null);

  // Follow the conversation down. Scrolls the transcript container only,
  // never the page — the page behind is locked by the overlay.
  useEffect(() => {
    const node = logRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [entries.length, busy]);

  // The most recent photograph the ancestor held up, if it hasn't been
  // waved away. One at a time: two is a gallery, and there is a gallery.
  const latestPhoto: ReunionPhotoRef | null = (() => {
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      const p = entries[i].photos[0];
      if (p && !dismissed.includes(p.id)) return p;
      if (entries[i].photos.length > 0) return null;
    }
    return null;
  })();

  function submit() {
    const text = draft.trim();
    if (!text || busy) return;
    setDraft("");
    onSend(text);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* ── The stage ─────────────────────────────────────────────────
          Bounded, not full-bleed. Sized as a fraction of the viewport so
          it keeps its proportions on a laptop and on a large display
          alike, which is exactly what the first build got wrong. */}
      <div className="relative h-[clamp(180px,32vh,340px)] shrink-0 overflow-hidden border-b border-neutral-200 bg-neutral-900">
        <div className="ft-reunion-enter absolute inset-0">
          <LivingPortrait
            src={portraitSrc}
            colorSrc={colorSrc}
            alt={name}
            speaking={speaking}
          >
            {faceOverlay}
          </LivingPortrait>
        </div>

        {latestPhoto ? (
          <PhotoDrift
            photo={latestPhoto}
            onDismiss={() => setDismissed((prev) => [...prev, latestPhoto.id])}
          />
        ) : null}
      </div>

      {/* ── The conversation ──────────────────────────────────────────── */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {/* The ribbon. Not dismissible, not collapsible, not a tooltip —
            a portrayal a family half-believes is worse than one they
            enjoy knowing what it is. It wears the app's amber note, the
            same block every other AI disclosure in the app uses, so it
            reads as a familiar mark rather than as a warning banner
            people have trained themselves to skip. */}
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] leading-snug text-amber-900">
          {t("reunionRibbon")}
        </p>

        <div
          ref={logRef}
          role="log"
          aria-live="polite"
          aria-label={t("reunionTranscriptLabel")}
          className="mt-3 space-y-3"
        >
          {entries.map((entry) =>
            entry.role === "user" ? (
              <div key={entry.id} className="flex justify-end">
                <p className="max-w-[92%] whitespace-pre-wrap rounded-lg rounded-br-sm bg-neutral-900 px-3 py-2 text-[13px] leading-relaxed text-white">
                  {entry.text}
                </p>
              </div>
            ) : (
              <p
                key={entry.id}
                className="whitespace-pre-wrap text-[13px] leading-relaxed text-neutral-800"
              >
                {entry.text}
              </p>
            )
          )}
          {busy ? (
            <p className="text-[13px] italic text-neutral-400">
              {t("reunionThinking", { name })}
            </p>
          ) : null}
          {errorText ? (
            <p
              role="status"
              className="flex items-center gap-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[13px] leading-relaxed text-red-800"
            >
              <span className="min-w-0 flex-1">{errorText}</span>
              <button
                type="button"
                onClick={onRetry}
                className="shrink-0 rounded-md border border-red-300 bg-white px-2 py-1 text-[12px] font-medium text-red-700 transition-colors hover:bg-red-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-200"
              >
                {t("reunionRetry")}
              </button>
            </p>
          ) : null}
        </div>
      </div>

      {/* ── The composer ──────────────────────────────────────────────── */}
      <div className="shrink-0 border-t border-neutral-200 px-3 py-2.5">
        <textarea
          rows={2}
          value={draft}
          maxLength={MAX_MESSAGE_CHARS}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            // Enter sends, Shift+Enter breaks the line — the chat panel's
            // contract, because this is the same gesture.
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              submit();
            }
          }}
          placeholder={t("reunionComposerPlaceholder", { name })}
          aria-label={t("reunionComposerPlaceholder", { name })}
          className="w-full resize-none rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-[13px] outline-none transition-colors focus:border-neutral-400 focus:ring-2 focus:ring-neutral-200"
        />
        <div className="mt-1.5 flex items-center gap-3">
          {toolbar}
          <div className="min-w-0 flex-1" />
          <button
            type="button"
            onClick={submit}
            disabled={busy || draft.trim().length === 0}
            className="shrink-0 rounded-md bg-neutral-900 px-3 py-1.5 text-[13px] font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy ? t("reunionSending") : t("reunionSend")}
          </button>
        </div>
      </div>
    </div>
  );
}
