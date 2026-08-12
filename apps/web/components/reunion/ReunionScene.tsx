"use client";

import { useEffect, useRef, useState } from "react";
import { useT } from "@/lib/i18n/context";
import type { ReunionPhotoRef } from "@/lib/ai/reunion";
import { LivingPortrait } from "./LivingPortrait";
import { PhotoDrift } from "./PhotoDrift";
import type { ReunionEntry } from "./useReunionChat";

// The scene itself: a face, a ribbon that never goes away, a transcript
// and one line to type in.
//
// The visual grammar is the photo Lightbox's — dark, centred, out of the
// app's chrome entirely — rather than the chat panel's, because this is
// not a tool being used, it is a room being entered. Warm neutrals over
// the app's cool ones for the same reason.

const MAX_MESSAGE_CHARS = 4000;

export function ReunionScene({
  name,
  years,
  portraitSrc,
  colorSrc,
  entries,
  busy,
  errorText,
  speaking,
  onSend,
  onRetry,
  toolbar,
}: {
  name: string;
  years: string;
  portraitSrc: string | null;
  colorSrc: string | null;
  entries: ReunionEntry[];
  busy: boolean;
  /** Already localised; null when the last turn went fine. */
  errorText: string | null;
  speaking: boolean;
  onSend: (text: string) => void;
  onRetry: () => void;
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
    <div className="ft-reunion-enter flex h-full w-full flex-col">
      {/* Stage */}
      <div className="relative min-h-0 flex-1">
        <LivingPortrait
          src={portraitSrc}
          colorSrc={colorSrc}
          alt={name}
          speaking={speaking}
        />

        <div className="pointer-events-none absolute inset-x-0 top-0 flex flex-col items-center px-6 pt-8">
          <h2 className="ft-reunion-title text-center font-serif text-[22px] tracking-[0.14em] text-amber-50/90">
            {name}
          </h2>
          {years ? (
            <p className="ft-reunion-title mt-1 text-[11px] tracking-[0.3em] text-amber-100/45">
              {years}
            </p>
          ) : null}
        </div>

        {latestPhoto ? (
          <PhotoDrift
            photo={latestPhoto}
            onDismiss={() => setDismissed((prev) => [...prev, latestPhoto.id])}
          />
        ) : null}
      </div>

      {/* Everything below the stage sits on a scrim so the text stays
          legible over whatever the photograph happens to be. */}
      <div className="relative z-10 shrink-0 bg-gradient-to-t from-black via-black/95 to-transparent px-4 pb-5 pt-8 sm:px-8">
        <div className="mx-auto w-full max-w-2xl">
          {/* The ribbon. Not dismissible, not collapsible, not a tooltip
              — a portrayal a family half-believes is worse than one they
              enjoy knowing what it is. */}
          <p className="mb-3 text-center text-[10px] uppercase tracking-[0.16em] text-amber-100/40">
            {t("reunionRibbon")}
          </p>

          <div
            ref={logRef}
            role="log"
            aria-live="polite"
            aria-label={t("reunionTranscriptLabel")}
            className="max-h-[26vh] space-y-3 overflow-y-auto pr-1"
          >
            {entries.map((entry) => (
              <p
                key={entry.id}
                className={
                  entry.role === "user"
                    ? "ml-auto max-w-[80%] rounded-2xl rounded-br-sm bg-neutral-800/80 px-3.5 py-2 text-[13px] leading-relaxed text-neutral-200"
                    : "max-w-[88%] whitespace-pre-wrap text-[15px] leading-relaxed text-amber-50/95"
                }
              >
                {entry.text}
              </p>
            ))}
            {busy ? (
              <p className="text-[15px] tracking-[0.4em] text-amber-100/40">···</p>
            ) : null}
            {errorText ? (
              <p role="status" className="flex items-center gap-3 text-[12px] text-red-300/90">
                {errorText}
                <button
                  type="button"
                  onClick={onRetry}
                  className="rounded px-1.5 py-0.5 text-[12px] underline decoration-red-300/40 underline-offset-2 transition-colors hover:text-red-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-300/50"
                >
                  {t("reunionRetry")}
                </button>
              </p>
            ) : null}
          </div>

          <div className="mt-3 flex items-end gap-2">
            <textarea
              rows={2}
              value={draft}
              maxLength={MAX_MESSAGE_CHARS}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  submit();
                }
              }}
              placeholder={t("reunionComposerPlaceholder", { name })}
              aria-label={t("reunionComposerPlaceholder", { name })}
              className="min-w-0 flex-1 resize-none rounded-md border border-amber-100/15 bg-white/5 px-3 py-2 text-[14px] text-amber-50 outline-none transition-colors placeholder:text-amber-100/25 focus:border-amber-100/35 focus:ring-2 focus:ring-amber-100/10"
            />
            <button
              type="button"
              onClick={submit}
              disabled={busy || draft.trim().length === 0}
              className="shrink-0 rounded-md border border-amber-200/35 bg-amber-100/10 px-4 py-2 text-[13px] font-medium text-amber-50 transition-colors hover:bg-amber-100/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-200/60 disabled:opacity-30 disabled:hover:bg-amber-100/10"
            >
              {busy ? t("reunionSending") : t("reunionSend")}
            </button>
          </div>

          {toolbar ? (
            <div className="mt-2.5 flex items-center gap-3">{toolbar}</div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
