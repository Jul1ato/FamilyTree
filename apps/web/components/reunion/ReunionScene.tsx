"use client";

import { useEffect, useRef, useState } from "react";
import { useT } from "@/lib/i18n/context";
import type { ReunionPhotoRef } from "@/lib/ai/reunion";
import { LivingPortrait } from "./LivingPortrait";
import { PhotoDrift } from "./PhotoDrift";
import type { ReunionEntry } from "./useReunionChat";

// The scene itself: a face, a ribbon that never goes away, one caption
// and one line to type in.
//
// The visual grammar is the photo Lightbox's — dark, centred, out of the
// app's chrome entirely — rather than the chat panel's, because this is
// not a tool being used, it is a room being entered. Warm neutrals over
// the app's cool ones for the same reason.
//
// The composition rule that everything here serves: THE FACE IS NEVER
// COVERED. Every earlier layout broke on the same reef — a transcript
// that stacks upward will eventually stack onto the chin, and a portrait
// with text on its mouth is a poster, not a person. So the conversation
// is shown the way film shows speech: only what is being said right now,
// as a caption under the face, replaced by the next thing said. The full
// exchange still exists and still matters — it lives in a glass panel at
// the side, one quiet button away, where it can grow forever without
// touching the stage.

const MAX_MESSAGE_CHARS = 4000;
/** The composer grows with the draft up to this, then scrolls inside. */
const COMPOSER_MAX_PX = 160;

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
  faceReady,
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
  faceReady?: boolean;
  /** Voice/face controls, injected so the scene stays layer-agnostic. */
  toolbar?: React.ReactNode;
}) {
  const t = useT();
  const [draft, setDraft] = useState("");
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [showLog, setShowLog] = useState(false);
  const draftRef = useRef<HTMLTextAreaElement>(null);
  const captionRef = useRef<HTMLDivElement>(null);
  const panelLogRef = useRef<HTMLDivElement>(null);

  // What is being said right now: the newest reply, plus — while the
  // answer is still coming — the line the visitor just spoke.
  const lastReply = (() => {
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      if (entries[i].role === "assistant") return entries[i];
    }
    return null;
  })();
  const lastEntry = entries[entries.length - 1];
  const pendingUser =
    busy && lastEntry && lastEntry.role === "user" ? lastEntry : null;

  // A new reply starts at its first word, like speech; the box scrolls
  // for the rare answer taller than the caption band.
  useEffect(() => {
    const node = captionRef.current;
    if (node) node.scrollTop = 0;
  }, [lastReply?.id]);

  // The side panel follows the conversation down, the way the old
  // transcript did.
  useEffect(() => {
    const node = panelLogRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [showLog, entries.length, busy]);

  // The composer is one quiet line until the draft needs more — a fixed
  // two-row box sitting empty reads as a form instead of a place to say
  // something.
  useEffect(() => {
    const el = draftRef.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.min(el.scrollHeight, COMPOSER_MAX_PX)}px`;
  }, [draft]);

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
    <div className="ft-reunion-enter relative h-full w-full overflow-hidden">
      {/* ── Stage: the whole room ─────────────────────────────────────── */}
      <div className="absolute inset-0">
        <LivingPortrait
          src={portraitSrc}
          colorSrc={colorSrc}
          alt={name}
          speaking={speaking}
          bloom={hasSpoken}
          faceReady={faceReady}
        >
          {faceLayer}
        </LivingPortrait>
      </div>

      {/* A breath of shadow along the ceiling, so the close control and a
          drifting photograph always sit on something dark no matter how
          bright the photograph behind them is. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 z-[5] h-28 bg-gradient-to-b from-black/55 to-transparent"
      />

      {/* Inferred colour is imagination, not record — so it says so,
          here as well as in the gallery. Quiet enough not to compete
          with the face, present enough that nobody discovers later
          that the colour of their great-grandmother's coat was a
          guess. Suppressed while the moving portrait is up: that
          layer is not the colourised still. */}
      {colorSrc && hasSpoken && !faceLayer ? (
        <span className="pointer-events-none absolute right-5 top-[4.5rem] z-20 rounded-sm bg-black/35 px-2 py-0.5 text-[9.5px] uppercase tracking-[0.12em] text-amber-100/45">
          {t("photoAiColorBadge")}
        </span>
      ) : null}

      {latestPhoto ? (
        <PhotoDrift
          photo={latestPhoto}
          onDismiss={() => setDismissed((prev) => [...prev, latestPhoto.id])}
        />
      ) : null}

      {/* ── The words, floating over the dark ─────────────────────────── */}
      <div className="absolute inset-x-0 bottom-0 z-10">
        {/* The scrim rises well above the content so the bust fades into
            it instead of ending at it. Text only ever sits in the ≥90%
            band at the bottom. */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 -top-56 bottom-0"
          style={{
            background:
              "linear-gradient(to top, #000 0%, rgba(0,0,0,0.96) 34%, rgba(0,0,0,0.78) 58%, rgba(0,0,0,0.38) 80%, transparent 100%)",
          }}
        />

        {/* The plaque, wide-screen form: a museum label in the lower-left
            corner, out of the face's column entirely. Only where there is
            real margin beside the column (xl:); narrower screens keep the
            centred form below. */}
        <div className="pointer-events-none absolute bottom-10 left-10 hidden max-w-[16rem] xl:block">
          <h2 className="ft-reunion-title font-serif text-[clamp(19px,1.6vw,26px)] leading-snug tracking-[0.12em] text-amber-50/95 [text-shadow:0_2px_28px_rgba(0,0,0,0.9)]">
            {name}
          </h2>
          {years ? (
            <p className="ft-reunion-title mt-2 flex items-center gap-3 text-[10.5px] tracking-[0.32em] text-amber-100/50">
              {years}
              <span
                aria-hidden="true"
                className="h-px w-10 bg-gradient-to-r from-amber-100/30 to-transparent"
              />
            </p>
          ) : null}
        </div>

        <div className="relative mx-auto flex w-full max-w-2xl flex-col px-4 pb-[max(1.1rem,env(safe-area-inset-bottom))] sm:px-8">
          {/* The plaque, centred form for screens without corner room. */}
          <div className="pointer-events-none mb-4 text-center xl:hidden">
            <h2 className="ft-reunion-title font-serif text-[clamp(19px,2vw,27px)] leading-tight tracking-[0.14em] text-amber-50/95 [text-shadow:0_2px_28px_rgba(0,0,0,0.9)]">
              {name}
            </h2>
            {years ? (
              <p className="ft-reunion-title mt-2 flex items-center justify-center gap-3.5 text-[10.5px] tracking-[0.32em] text-amber-100/50">
                <span
                  aria-hidden="true"
                  className="h-px w-8 bg-gradient-to-r from-transparent to-amber-100/30"
                />
                {years}
                <span
                  aria-hidden="true"
                  className="h-px w-8 bg-gradient-to-l from-transparent to-amber-100/30"
                />
              </p>
            ) : null}
          </div>

          {/* The caption: what is being said, and nothing older. min-h so
              the composer holds its place while the first reply is still
              coming. aria-live announces each reply; the history lives in
              the panel. */}
          <div
            ref={captionRef}
            role="log"
            aria-live="polite"
            aria-label={t("reunionTranscriptLabel")}
            // No fade mask at the top: with a fresh caption at scrollTop 0
            // it dimmed the FIRST LINE of every reply, which read as a
            // glitch, not a style (Dirk's 2026-08-31 night screenshots).
            // The rare over-tall reply simply scrolls.
            className="max-h-[19vh] min-h-[3.25rem] space-y-3 overflow-y-auto pr-1"
          >
            {lastReply ? (
              <p
                key={lastReply.id}
                className="ft-reunion-line mx-auto max-w-[60ch] whitespace-pre-wrap font-serif text-[16.5px] leading-[1.8] text-amber-50/95"
              >
                {lastReply.text}
              </p>
            ) : null}
            {pendingUser ? (
              <p
                key={pendingUser.id}
                className="ft-reunion-line mx-auto max-w-[60ch] text-right text-[12.5px] italic leading-relaxed text-neutral-300/60"
              >
                {pendingUser.text}
              </p>
            ) : null}
            {busy ? (
              <p
                className="flex items-center justify-center gap-1.5 pt-1"
                aria-hidden="true"
              >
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
                className="mx-auto flex max-w-[60ch] items-center gap-3 rounded-lg border border-red-400/20 bg-red-500/[0.07] px-3.5 py-2.5 text-[12.5px] leading-snug text-red-200/90"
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

          {/* One field with the send inside it. Glass over the scene
              rather than a boxed form; the arrow is the whole button. */}
          <div className="mt-4 rounded-2xl border border-white/10 bg-white/[0.06] shadow-[0_12px_48px_-12px_rgba(0,0,0,0.9)] backdrop-blur-xl transition-colors focus-within:border-amber-200/35 focus-within:bg-white/[0.08]">
            <div className="relative">
              <textarea
                ref={draftRef}
                rows={1}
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
                className="block w-full resize-none bg-transparent px-4 py-3 pr-14 text-[14.5px] leading-relaxed text-amber-50 outline-none placeholder:text-amber-100/30"
              />
              <button
                type="button"
                onClick={submit}
                disabled={busy || draft.trim().length === 0}
                aria-label={t("reunionSend")}
                title={t("reunionSend")}
                className="absolute bottom-1.5 right-1.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-amber-200/35 bg-amber-100/15 text-amber-100 transition-colors hover:bg-amber-100/25 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-200/60 disabled:opacity-25 disabled:hover:bg-amber-100/15"
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2.2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="h-4 w-4"
                >
                  <path d="M12 19V5" />
                  <path d="M5 12l7-7 7 7" />
                </svg>
              </button>
            </div>
          </div>

          <div className="mt-2.5 flex items-center justify-center gap-4">
            {hasSpoken ? (
              <button
                type="button"
                onClick={() => setShowLog((v) => !v)}
                aria-expanded={showLog}
                className="rounded-full border border-amber-100/10 px-3.5 py-1.5 text-[11px] text-amber-100/45 transition-colors hover:border-amber-100/25 hover:text-amber-100/85 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-200/40"
              >
                {showLog
                  ? t("reunionTranscriptHide")
                  : t("reunionTranscriptShow")}
              </button>
            ) : null}
            {toolbar}
          </div>

          {/* The ribbon. Not dismissible, not collapsible, not a tooltip
              — a portrayal a family half-believes is worse than one they
              enjoy knowing what it is. At the foot of the scene:
              permanently on screen, honest, out of the emotional centre. */}
          <p className="mx-auto mt-3.5 max-w-md text-center text-[9px] uppercase leading-[1.8] tracking-[0.14em] text-amber-100/30">
            {t("reunionRibbon")}
          </p>
        </div>
      </div>

      {/* ── The full exchange, one quiet button away ──────────────────── */}
      {showLog ? (
        <aside
          aria-label={t("reunionTranscriptLabel")}
          className="ft-reunion-line absolute inset-y-0 right-0 z-20 flex w-full flex-col border-l border-white/10 bg-black/70 backdrop-blur-2xl sm:w-[24rem]"
        >
          <div className="flex items-center justify-between px-5 pb-3 pt-[4.25rem]">
            <h3 className="text-[10.5px] uppercase tracking-[0.2em] text-amber-100/50">
              {t("reunionTranscriptLabel")}
            </h3>
            <button
              type="button"
              onClick={() => setShowLog(false)}
              aria-label={t("reunionTranscriptHide")}
              className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[15px] text-white/45 transition-colors hover:bg-white/10 hover:text-white/90 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/50"
            >
              ×
            </button>
          </div>
          <div
            ref={panelLogRef}
            className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-6"
          >
            {entries.map((entry) => (
              <p
                key={entry.id}
                className={
                  entry.role === "user"
                    ? "ml-auto max-w-[85%] rounded-2xl rounded-br-md border border-white/[0.06] bg-white/[0.07] px-3.5 py-2 text-[13px] leading-relaxed text-neutral-100/90"
                    : "max-w-[95%] whitespace-pre-wrap font-serif text-[14.5px] leading-[1.75] text-amber-50/95"
                }
              >
                {entry.text}
              </p>
            ))}
          </div>
        </aside>
      ) : null}
    </div>
  );
}
