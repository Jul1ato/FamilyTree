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
//
// Layout is three stacked bands, and the order matters: the face, the
// plaque under it, then the conversation. The name sits directly beneath
// the portrait rather than pinned to the top of the screen — on a laptop
// the difference is nothing, but on a large display a title against the
// ceiling and a face floating in the middle stop being one object and
// become two unrelated ones, which is exactly how the first build read.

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
  faceLayer,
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
  /**
   * The moving face, when a layer above the photograph is live.
   *
   * Passed through to LivingPortrait's frame rather than mounted beside
   * it: inside, it inherits the same crop, drift, grain and vignette and
   * the still image fades out underneath it, which is what makes the
   * upgrade a dissolve and the failure back down invisible. Mounted as a
   * sibling it would simply be a video laid over the whole scene,
   * conversation included.
   */
  faceLayer?: React.ReactNode;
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

  // The greeting has landed. Two things hang off this single fact: the
  // colour bloom is released (it is timed to the reply, not to a
  // stopwatch), and the badge that admits the colour was inferred appears
  // with it.
  const hasSpoken = entries.some((e) => e.role === "assistant");

  function submit() {
    const text = draft.trim();
    if (!text || busy) return;
    setDraft("");
    onSend(text);
  }

  return (
    <div className="ft-reunion-enter flex h-full w-full flex-col">
      {/* ── Stage: the room, the subject, and the plaque ──────────────── */}
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="relative min-h-0 flex-1">
          <LivingPortrait
            src={portraitSrc}
            colorSrc={colorSrc}
            alt={name}
            speaking={speaking}
            bloom={hasSpoken}
          >
            {faceLayer}
          </LivingPortrait>

          {/* Inferred colour is imagination, not record — so it says so,
              here as well as in the gallery. Quiet enough not to compete
              with the face, present enough that nobody discovers later
              that the colour of their great-grandmother's coat was a
              guess. Suppressed while the moving portrait is up: that
              layer is not the colourised still. */}
          {colorSrc && hasSpoken && !faceLayer ? (
            <span className="pointer-events-none absolute bottom-4 right-5 z-10 rounded-sm bg-black/35 px-2 py-0.5 text-[9.5px] uppercase tracking-[0.12em] text-amber-100/45">
              {t("photoAiColorBadge")}
            </span>
          ) : null}

          {latestPhoto ? (
            <PhotoDrift
              photo={latestPhoto}
              onDismiss={() => setDismissed((prev) => [...prev, latestPhoto.id])}
            />
          ) : null}
        </div>

        {/* The plaque. Flanking rules on the years rather than a bare
            line of tracked-out digits: on black, unbounded small caps
            dissolve into the background instead of terminating. */}
        <div className="pointer-events-none relative shrink-0 px-6 pb-1 pt-4 text-center">
          <h2 className="ft-reunion-title font-serif text-[clamp(20px,2.3vw,30px)] leading-tight tracking-[0.13em] text-amber-50/90">
            {name}
          </h2>
          {years ? (
            <p className="ft-reunion-title mt-2.5 flex items-center justify-center gap-3.5 text-[11px] tracking-[0.3em] text-amber-100/45">
              <span aria-hidden="true" className="h-px w-7 bg-amber-100/20" />
              {years}
              <span aria-hidden="true" className="h-px w-7 bg-amber-100/20" />
            </p>
          ) : null}
        </div>
      </div>

      {/* ── Conversation ─────────────────────────────────────────────────
          On a scrim so the text stays legible over whatever the
          photograph happens to be. */}
      <div className="relative z-10 shrink-0 bg-gradient-to-t from-black via-black/95 to-transparent px-4 pb-6 pt-7 sm:px-8">
        <div className="mx-auto w-full max-w-2xl">
          {/* The ribbon. Not dismissible, not collapsible, not a tooltip
              — a portrayal a family half-believes is worse than one they
              enjoy knowing what it is. Held to a narrow measure and
              allowed to wrap: run out to the full column width and this
              becomes a thin system banner, which is precisely the thing
              people have learned to stop reading. */}
          <div className="mb-5 flex flex-col items-center">
            <span
              aria-hidden="true"
              className="mb-4 h-px w-full max-w-[11rem] bg-gradient-to-r from-transparent via-amber-100/20 to-transparent"
            />
            <p className="max-w-md text-center text-[10px] uppercase leading-[1.8] tracking-[0.13em] text-amber-100/40">
              {t("reunionRibbon")}
            </p>
          </div>

          {/* min-h so the composer holds its place while the first reply
              is still coming — without it the whole block jumps upward
              the moment the greeting lands. */}
          <div
            ref={logRef}
            role="log"
            aria-live="polite"
            aria-label={t("reunionTranscriptLabel")}
            className="max-h-[30vh] min-h-[3.25rem] space-y-4 overflow-y-auto pr-1"
          >
            {entries.map((entry) => (
              <p
                key={entry.id}
                className={
                  entry.role === "user"
                    ? "ml-auto max-w-[80%] rounded-2xl rounded-br-sm bg-neutral-800/80 px-3.5 py-2 text-[13px] leading-relaxed text-neutral-200"
                    : "max-w-[88%] whitespace-pre-wrap text-[15.5px] leading-[1.75] text-amber-50/95"
                }
              >
                {entry.text}
              </p>
            ))}
            {busy ? (
              <p className="flex items-center gap-1.5 pt-1" aria-hidden="true">
                {[0, 1, 2].map((i) => (
                  <span
                    key={i}
                    className="ft-reunion-think h-1.5 w-1.5 rounded-full bg-amber-100/60"
                    style={{ animationDelay: `${i * 0.18}s` }}
                  />
                ))}
              </p>
            ) : null}
            {errorText ? (
              <div
                role="status"
                className="flex items-center gap-3 rounded-lg border border-red-400/20 bg-red-500/[0.07] px-3.5 py-2.5 text-[12.5px] leading-snug text-red-200/90"
              >
                <span className="min-w-0 flex-1">{errorText}</span>
                <button
                  type="button"
                  onClick={onRetry}
                  className="shrink-0 rounded-md border border-red-300/25 px-2.5 py-1 text-[12px] font-medium text-red-100 transition-colors hover:bg-red-400/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-300/50"
                >
                  {t("reunionRetry")}
                </button>
              </div>
            ) : null}
          </div>

          {/* One field with the button inside it. A detached button
              beside a textarea reads as a form; this reads as a place to
              say something. */}
          <div className="mt-4 rounded-xl border border-amber-100/15 bg-white/[0.04] transition-colors focus-within:border-amber-100/35 focus-within:bg-white/[0.06]">
            <div className="relative">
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
                className="block w-full resize-none bg-transparent px-4 py-3 pr-[7.5rem] text-[14px] leading-relaxed text-amber-50 outline-none placeholder:text-amber-100/25"
              />
              <button
                type="button"
                onClick={submit}
                disabled={busy || draft.trim().length === 0}
                className="absolute bottom-2.5 right-2.5 shrink-0 rounded-lg border border-amber-200/35 bg-amber-100/10 px-4 py-1.5 text-[13px] font-medium text-amber-50 transition-colors hover:bg-amber-100/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-200/60 disabled:opacity-25 disabled:hover:bg-amber-100/10"
              >
                {busy ? t("reunionSending") : t("reunionSend")}
              </button>
            </div>
          </div>

          {toolbar ? (
            <div className="mt-3 flex items-center justify-center gap-4">
              {toolbar}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
