"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocale, useT } from "@/lib/i18n/context";
import { avatarPublicUrl } from "@/lib/tree/avatar-url";
import { yearOf } from "@/lib/date";
import type { TreePerson } from "@/lib/tree/types";
import type { ReunionFace, ReunionVoice } from "@/lib/records/ai-settings";
import { btnPrimaryCls } from "@/components/tree/PersonDrawer";
import { initialsOf } from "./LivingPortrait";
import { ReunionInterstitial } from "./ReunionInterstitial";
import { ReunionScene } from "./ReunionScene";
import { useReunionChat, reunionErrorText } from "./useReunionChat";
import { useSpeech } from "./useSpeech";
import { useAvatarStream } from "./useAvatarStream";
import { StreamStage } from "./StreamStage";

// Weerzien — the shell.
//
// Owns three things and delegates everything else:
//
//  1. The a11y contract. Copied from the photo Lightbox
//     (PhotoGallerySection.tsx), which is the only dialog in this app
//     that gets it right: portal out of the drawer's scroll container,
//     move focus in, restore it on close, lock the body, trap Tab, and —
//     the part everyone forgets — handle Escape in the CAPTURE phase, so
//     it closes this and not the drawer underneath. z-[300] rather than
//     the Lightbox's z-[200]: both can legitimately be open, and a photo
//     opened from the gallery behind this must not land on top of it.
//
//  2. The staging. The greeting request fires on mount, BEHIND the
//     interstitial, so the model's two or three seconds are spent while
//     someone is reading rather than while they watch a spinner. The
//     interstitial holds for a minimum beat so a fast reply doesn't
//     flash past.
//
//  3. Which layer of the ladder is live. Voice and face both degrade
//     downward on any failure and the scene never changes shape.
//
// What it deliberately does NOT own: the conversation (useReunionChat,
// in memory only) and the persona (the server).

const ACK_KEY = "ft-reunion-ack-v1";
/** Long enough that a fast greeting doesn't flash the interstitial past. */
const MIN_INTERSTITIAL_MS = 1500;

interface GalleryPhoto {
  id: string;
  storagePath: string;
  colorPath?: string | null;
  sortOrder: number;
}

export function ReunionOverlay({
  treeId,
  person,
  voice,
  face,
  onClose,
}: {
  treeId: string;
  person: TreePerson;
  voice: ReunionVoice;
  face: ReunionFace;
  onClose: () => void;
}) {
  const t = useT();
  const { locale } = useLocale();
  const titleId = useId();
  const overlayRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const enterRef = useRef<HTMLButtonElement>(null);

  const [entered, setEntered] = useState(false);
  const [firstRun, setFirstRun] = useState(true);
  const [gallery, setGallery] = useState<GalleryPhoto[]>([]);

  const chat = useReunionChat(treeId, person.id);
  const speech = useSpeech({ treeId, mode: voice, locale, gender: person.gender });
  const stream = useAvatarStream({
    treeId,
    personId: person.id,
    enabled: face === "stream" && entered,
  });

  // ── Read the acknowledgement, and start the greeting ────────────────

  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setFirstRun(window.localStorage.getItem(ACK_KEY) !== "1");
    } catch {
      // Storage blocked: show the long form every time. That is the
      // failure direction that keeps the promise rather than the one
      // that quietly stops making it.
    }
  }, []);

  // Fires once, on mount, behind the interstitial. `greet` is stable and
  // guards itself against a second call, which matters because
  // StrictMode mounts every effect twice in development and a second
  // greeting is a second paid API call.
  useEffect(() => {
    void chat.greet();
  }, [chat]);

  // The gallery is only needed for two things: a portrait when the avatar
  // is missing or small, and the colourised variant of it. Fetched from
  // the same endpoint the drawer's gallery uses.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/persons/${person.id}/photos`, {
          cache: "no-store",
        });
        if (!res.ok) return;
        const body = (await res.json()) as { photos?: GalleryPhoto[] };
        if (!cancelled) setGallery(body.photos ?? []);
      } catch {
        // A missing gallery means the avatar, or the drawn absence. Not
        // worth an error state inside a scene about someone's grandmother.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [person.id]);

  // ── Speak each new reply ────────────────────────────────────────────

  const lastSpokenRef = useRef<number | null>(null);
  useEffect(() => {
    if (!entered) return;
    const last = chat.entries[chat.entries.length - 1];
    if (!last || last.role !== "assistant") return;
    if (lastSpokenRef.current === last.id) return;
    lastSpokenRef.current = last.id;
    // The moving portrait speaks for itself — literally. Driving both
    // would produce two voices half a second apart.
    if (stream.live) stream.speak(last.text);
    else speech.speak(last.text);
  }, [entered, chat.entries, speech, stream]);

  // ── a11y shell ──────────────────────────────────────────────────────

  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    return () => previouslyFocused?.focus?.();
  }, []);

  useEffect(() => {
    (entered ? closeRef : enterRef).current?.focus();
  }, [entered]);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  const close = useCallback(() => {
    speech.stop();
    stream.close();
    onClose();
  }, [speech, stream, onClose]);

  // CAPTURE phase, and stopPropagation. The drawer under this closes
  // itself on a bubbling Escape, so without both the key would dismiss
  // the scene AND the page behind it in one press.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      close();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [close]);

  function trapTab(e: React.KeyboardEvent) {
    if (e.key !== "Tab") return;
    const focusables = overlayRef.current?.querySelectorAll<HTMLElement>(
      "button:not([disabled]), textarea:not([disabled])"
    );
    if (!focusables || focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  // ── Enter ───────────────────────────────────────────────────────────

  // Stamped in an effect, not at render: Date.now() during render is a
  // different value on every re-render, so the "hold the interstitial
  // for a beat" maths would drift with the component rather than with
  // the clock.
  const openedAtRef = useRef(0);
  useEffect(() => {
    openedAtRef.current = Date.now();
  }, []);
  const enter = useCallback(() => {
    try {
      window.localStorage.setItem(ACK_KEY, "1");
    } catch {
      /* see above — remembering is a nicety, the promise is not */
    }
    const waited = Date.now() - openedAtRef.current;
    const remaining = Math.max(0, MIN_INTERSTITIAL_MS - waited);
    window.setTimeout(() => setEntered(true), remaining);
  }, []);

  // ── What this session sends outside the app ─────────────────────────

  const consentLines: string[] = [];
  if (voice === "elevenlabs") consentLines.push(t("recReunionVoiceElevenlabs"));
  if (face === "stream") consentLines.push(t("recReunionFaceStream"));

  // ── Portrait sources ────────────────────────────────────────────────

  const firstPhoto = gallery[0] ?? null;
  const avatarSrc = person.avatarUrl ?? avatarPublicUrl(person.avatarPath);
  const portraitSrc =
    avatarSrc ?? (firstPhoto ? `/api/photos/${firstPhoto.storagePath}` : null);
  // The bloom only makes sense over the black-and-white original it was
  // derived from — over an unrelated avatar it is just a different photo
  // fading in on top of a face.
  const colorSrc =
    !avatarSrc && firstPhoto?.colorPath ? `/api/photos/${firstPhoto.colorPath}` : null;

  const birthYear = yearOf(person.birth);
  const deathYear = yearOf(person.death);
  const years =
    birthYear || deathYear ? `${birthYear ?? "?"} – ${deathYear ?? "?"}` : "";

  const errorText = chat.refused
    ? t("reunionRefusal")
    : chat.failed
    ? reunionErrorText(chat.errorCode, t)
    : null;

  return createPortal(
    // The app's overlay chrome, not a bespoke one: same scrim, same white
    // card, same header rule and same close affordance as RecordsOverlay,
    // because this is the same product. The first build put the whole
    // feature on full-bleed black in a serif face and it read as a
    // different application bolted on — which is exactly what a family
    // should never wonder about a page holding their grandmother.
    //
    // The one thing that stays dark is the stage inside the card. That is
    // not a leftover: a photograph needs a dark mat the way it needs one
    // on a gallery wall, and confining the darkness to the frame is what
    // makes it read as a portrait rather than as a theme.
    <div
      ref={overlayRef}
      onKeyDown={trapTab}
      className="fixed inset-0 z-[300] flex items-center justify-center bg-neutral-900/40 p-4"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="ft-fade-in flex h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded bg-white text-sm shadow-xl"
      >
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-neutral-100 px-4 py-3">
          <div className="min-w-0">
            <div
              id={titleId}
              className="truncate text-base font-semibold tracking-tight text-neutral-900"
            >
              {person.name}
            </div>
            {years ? (
              <div className="truncate text-xs text-neutral-500">{years}</div>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {/* Amber, the app's existing "this is AI" mark — the same one
                the proposals and the drawer button already wear. The
                ribbon downstairs says it at length; this says it at a
                glance, and it is on screen in every state. */}
            <span className="hidden items-center rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-900 sm:inline-flex">
              {t("reunionBadge")}
            </span>
            <button
              ref={closeRef}
              type="button"
              onClick={close}
              title={t("reunionClose")}
              className="text-xs text-neutral-500 transition-colors hover:text-neutral-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-300"
            >
              {t("reunionClose")}
            </button>
          </div>
        </header>

        {!entered ? (
          <ReunionInterstitial
            name={person.name}
            portraitSrc={portraitSrc}
            firstRun={firstRun}
            consentLines={consentLines}
            onEnter={enter}
            onCancel={close}
            enterRef={enterRef}
          />
        ) : chat.thin ? (
          <ThinState name={person.name} onClose={close} />
        ) : (
          <ReunionScene
            name={person.name}
            portraitSrc={portraitSrc}
            colorSrc={colorSrc}
            entries={chat.entries}
            busy={chat.busy}
            errorText={errorText}
            speaking={speech.speaking || stream.speaking}
            onSend={chat.send}
            onRetry={chat.retry}
            // The moving portrait, when there is one. Rendered inside the
            // stage and over the still image rather than instead of it,
            // so a mid-sentence failure is a dissolve back to the
            // photograph and nothing else on the page moves.
            faceOverlay={stream.live ? <StreamStage stream={stream} /> : null}
            toolbar={
              <>
                {speech.available ? (
                  <button
                    type="button"
                    onClick={speech.toggleMuted}
                    aria-pressed={speech.muted}
                    className="shrink-0 text-[11px] text-neutral-500 transition-colors hover:text-neutral-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-300"
                  >
                    {speech.muted ? t("reunionUnmute") : t("reunionMute")}
                  </button>
                ) : null}
                {stream.failed ? (
                  <span className="text-[11px] text-neutral-400">
                    {t("reunionStreamFailed")}
                  </span>
                ) : null}
              </>
            }
          />
        )}
      </div>
    </div>,
    document.body
  );
}

/**
 * Not enough recorded to portray anyone — an invitation, not an error.
 *
 * This is the growth loop the whole feature was worth building for: the
 * one moment where "add notes and photos to this person" is something
 * somebody actually wants to do.
 */
function ThinState({ name, onClose }: { name: string; onClose: () => void }) {
  const t = useT();
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 py-10 text-center">
      {/* The same empty frame the stage would have shown, in miniature.
          This state is about a life the archive has not been given yet,
          and the frame says that faster than the sentence does. */}
      <div className="flex h-20 w-20 items-center justify-center rounded-full border border-neutral-200 bg-neutral-50">
        <span
          aria-hidden="true"
          className="select-none text-[22px] font-medium tracking-wide text-neutral-300"
        >
          {initialsOf(name)}
        </span>
      </div>
      <p className="mt-6 max-w-sm text-[13px] leading-relaxed text-neutral-600">
        {t("reunionThin", { name })}
      </p>
      <button type="button" onClick={onClose} className={`mt-6 ${btnPrimaryCls}`}>
        {t("reunionThinAddNotes")}
      </button>
    </div>
  );
}
