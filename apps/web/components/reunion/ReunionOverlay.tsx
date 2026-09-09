"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocale, useT } from "@/lib/i18n/context";
import { avatarPublicUrl } from "@/lib/tree/avatar-url";
import { yearOf } from "@/lib/date";
import type { TreePerson } from "@/lib/tree/types";
import type { ReunionFace, ReunionVoice } from "@/lib/records/ai-settings";
import { initialsOf, usePortraitSource } from "./LivingPortrait";
import { ReunionInterstitial } from "./ReunionInterstitial";
import { ReunionScene } from "./ReunionScene";
import { useReunionChat, reunionErrorText } from "./useReunionChat";
import { useSpeech } from "./useSpeech";
import { useAvatarStream } from "./useAvatarStream";
import { StreamStage } from "./StreamStage";
import { ModelStage } from "./ModelStage";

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
  onOpenRecords,
  onClose,
}: {
  treeId: string;
  person: TreePerson;
  voice: ReunionVoice;
  face: ReunionFace;
  /**
   * Absent when records aren't reachable for this viewer — the thin
   * state simply drops the hop rather than offering a dead button.
   */
  onOpenRecords?: (personId: string) => void;
  onClose: () => void;
}) {
  const t = useT();
  const { locale } = useLocale();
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
    locale,
    enabled: face === "stream" && entered,
  });

  // ── Layer 3: the 3D head (Phase E) ──────────────────────────────────
  //
  // One fetch answers whether this person has a generated head; most
  // don't, and for them model3d mode IS portrait mode. `modelFailed` is
  // this layer's stream.fail(): ModelStage calls it once and the ladder
  // steps back down to the photograph for the rest of the session.
  const [modelUrl, setModelUrl] = useState<string | null>(null);
  const [modelReady, setModelReady] = useState(false);
  const onModelReady = useCallback(() => setModelReady(true), []);
  const [modelFailed, setModelFailed] = useState(false);
  const onModelFail = useCallback(() => setModelFailed(true), []);
  useEffect(() => {
    if (face !== "model3d") return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(
          `/api/trees/${treeId}/ai/reunion/model3d?personId=${person.id}`,
          { cache: "no-store" }
        );
        if (!res.ok) throw new Error(`Model lookup failed: ${res.status}`);
        const body = (await res.json()) as { url?: string | null };
        if (!cancelled && body.url) setModelUrl(body.url);
      } catch {
        if (!cancelled) setModelFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [face, treeId, person.id]);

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

  // The moving portrait just dropped. Whatever it was in the middle of
  // saying was never said by anything: the stream refused it and the
  // browser was never asked, because the routing decision was made before
  // the refusal came back. Forgetting what was "already spoken" lets the
  // effect below pick that reply up again and give it to the browser —
  // otherwise the visitor watches a paragraph of their grandmother's
  // words appear in complete silence, and only the NEXT one is voiced.
  //
  // Declared before the speaking effect so it runs first in the same
  // commit.
  useEffect(() => {
    if (stream.failed) lastSpokenRef.current = null;
  }, [stream.failed]);

  useEffect(() => {
    if (!entered) return;
    const last = chat.entries[chat.entries.length - 1];
    if (!last || last.role !== "assistant") return;
    if (lastSpokenRef.current === last.id) return;
    lastSpokenRef.current = last.id;
    // The moving portrait speaks for itself — literally. Driving both
    // would produce two voices half a second apart.
    if (stream.live) {
      stream.speak(last.text);
    } else {
      speech.speak(last.text);
      // "Reconnect on next message": an idle close is reopened by the
      // next thing that gets said. This reply is voiced locally — the
      // negotiation takes a few seconds — and the one after it moves.
      // A no-op after the hard stop or a failure, by design.
      stream.resume();
    }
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
  const gallerySrc = firstPhoto ? `/api/photos/${firstPhoto.storagePath}` : null;
  // The avatar is the face on the card and the obvious first choice — but
  // it is often a 256px crop uploaded years ago, and this is a
  // full-screen stage where a 1600px gallery photograph beats it every
  // time. The hook loads the avatar, measures it, and swaps if it turns
  // out to be small. Computing the source inline instead (which is what
  // this did) meant the probe never ran and every small avatar was
  // upscaled across the whole room.
  const portraitSrc = usePortraitSource(avatarSrc, gallerySrc);
  // The bloom only makes sense over the black-and-white original it was
  // derived from — over an unrelated avatar it is just a different photo
  // fading in on top of a face. Keyed on which source actually won, not
  // on whether an avatar merely exists: a small avatar that lost to the
  // gallery photograph has the colourised variant of that photograph
  // sitting right there, and the old test threw it away.
  const colorSrc =
    portraitSrc && portraitSrc === gallerySrc && firstPhoto?.colorPath
      ? `/api/photos/${firstPhoto.colorPath}`
      : null;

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
    <div
      ref={overlayRef}
      role="dialog"
      aria-modal="true"
      aria-label={t("reunionMeet", { name: person.name })}
      onKeyDown={trapTab}
      className="fixed inset-0 z-[300] flex items-center justify-center bg-black"
    >
      {/* Quiet until you look for it. On a nearly empty screen the
          brightest element is whatever the eye lands on first, and that
          must not be the way out. */}
      <button
        ref={closeRef}
        type="button"
        onClick={close}
        title={t("reunionClose")}
        aria-label={t("reunionClose")}
        className="absolute right-5 top-5 z-30 inline-flex h-9 items-center justify-center rounded-full bg-white/[0.06] px-4 text-[12px] text-white/45 transition-colors hover:bg-white/15 hover:text-white/90 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/50"
      >
        {t("reunionClose")}
      </button>

      {!entered ? (
        <ReunionInterstitial
          name={person.name}
          years={years}
          portraitSrc={portraitSrc}
          firstRun={firstRun}
          consentLines={consentLines}
          onEnter={enter}
          onCancel={close}
          enterRef={enterRef}
        />
      ) : chat.thin ? (
        <ThinState
          name={person.name}
          onClose={close}
          onFindRecords={
            onOpenRecords
              ? () => {
                  close();
                  onOpenRecords(person.id);
                }
              : undefined
          }
        />
      ) : (
        <ReunionScene
          name={person.name}
          years={years}
          portraitSrc={portraitSrc}
          colorSrc={colorSrc}
          entries={chat.entries}
          busy={chat.busy}
          errorText={errorText}
          speaking={speech.speaking || stream.speaking}
          onSend={chat.send}
          onRetry={chat.retry}
          // Handed down into the portrait's own frame rather than mounted
          // over the scene, so the moving face lands in exactly the crop
          // the photograph occupied. Gated on the track as well as on
          // `live`: StreamStage renders nothing without a MediaStream, and
          // an empty element here would still fade the photograph out and
          // leave a black rectangle where a face was.
          faceReady={stream.live || modelReady}
          faceLayer={
            entered && stream.live && stream.mediaStream ? (
              <StreamStage stream={stream} />
            ) : entered && face === "model3d" && modelUrl && !modelFailed ? (
              // The 3D head fades itself in only once it draws; until
              // then the stage shows the sepia room — the entrance beat,
              // not a broken image. Any failure calls onFail once and
              // this branch turns null for good.
              <ModelStage
                src={modelUrl}
                speaking={speech.speaking}
                onFail={onModelFail}
                onReady={onModelReady}
              />
            ) : null
          }
          toolbar={
            <>
              {speech.available ? (
                <button
                  type="button"
                  onClick={speech.toggleMuted}
                  aria-pressed={speech.muted}
                  className="rounded-full border border-amber-100/10 px-3.5 py-1.5 text-[11px] text-amber-100/45 transition-colors hover:border-amber-100/25 hover:text-amber-100/85 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-200/40"
                >
                  {speech.muted ? t("reunionUnmute") : t("reunionMute")}
                </button>
              ) : null}
              {/* One quiet line for the whole face layer, in the order a
                  session actually moves through: waking, rested, gone.
                  Never an alert — nothing here is the visitor's problem
                  and nothing here interrupts what they came for. */}
              {face === "stream" ? (
                <span className="text-[11px] text-amber-100/30">
                  {stream.failed
                    ? t("reunionStreamFailed")
                    : stream.ended
                    ? t("reunionStreamEnded")
                    : stream.connecting
                    ? t("reunionStreamStarting")
                    : null}
                </span>
              ) : null}
              {face === "model3d" && modelFailed ? (
                <span className="text-[11px] text-amber-100/30">
                  {t("reunionModelFailed")}
                </span>
              ) : null}
            </>
          }
        />
      )}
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
function ThinState({
  name,
  onClose,
  onFindRecords,
}: {
  name: string;
  onClose: () => void;
  onFindRecords?: () => void;
}) {
  const t = useT();
  return (
    <div className="ft-reunion-enter relative flex w-full max-w-[30rem] flex-col items-center px-6">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-1/2 h-[170%] w-[190%] -translate-x-1/2 -translate-y-1/2"
        style={{
          background:
            "radial-gradient(ellipse at 50% 45%, rgba(122,96,68,0.26) 0%, rgba(42,33,25,0.16) 42%, transparent 72%)",
        }}
      />
      <div className="relative flex flex-col items-center text-center">
        {/* The same empty frame the stage would have shown — this state
            is about a life the archive hasn't been given yet, and the
            frame says that faster than the sentence does. */}
        <div
          aria-hidden="true"
          className="ft-reunion-halo flex h-24 w-24 items-center justify-center rounded-full border border-amber-200/20"
          style={{
            background:
              "radial-gradient(circle at 50% 38%, rgba(255,225,190,0.10) 0%, transparent 72%)",
          }}
        >
          <span className="select-none font-serif text-[26px] tracking-[0.08em] text-amber-100/25">
            {initialsOf(name)}
          </span>
        </div>
        <p className="mt-8 text-[15px] leading-[1.75] text-amber-50/90">
          {t("reunionThin", { name })}
        </p>
        {/* Two ways out, both of them forward. The archive is thin
            because nobody has written this life down yet, and the two
            things that fix that are typing it in and going to look for
            it — so the state offers exactly those, and never a bare
            "close". The records hop is dropped rather than disabled
            where the viewer cannot reach records at all. */}
        <div className="mt-8 flex flex-col items-center gap-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-full border border-amber-200/45 bg-amber-100/[0.12] px-7 py-2.5 text-[13px] font-medium tracking-[0.04em] text-amber-50 shadow-[0_0_45px_-16px_rgba(251,191,36,0.5)] transition-colors hover:bg-amber-100/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-200/60"
          >
            {t("reunionThinAddNotes")}
          </button>
          {onFindRecords ? (
            <button
              type="button"
              onClick={onFindRecords}
              className="rounded-full border border-amber-100/15 px-6 py-2 text-[12.5px] text-amber-100/55 transition-colors hover:border-amber-100/30 hover:text-amber-100/90 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-200/40"
            >
              {t("reunionThinFindRecords")}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
