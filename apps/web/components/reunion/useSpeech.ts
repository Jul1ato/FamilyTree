"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Locale } from "@/lib/i18n/translations";
import type { ReunionVoice } from "@/lib/records/ai-settings";

// One voice, two engines.
//
// Engine 1 is the browser's own speechSynthesis: free, offline, private,
// and on a modern Mac or Windows machine genuinely good. It is the
// default and the floor.
//
// Engine 2 proxies ElevenLabs through our own route so the key never
// reaches the browser. It is better, it costs money per character, and it
// is opt-in per tree.
//
// The contract between them is that engine 2 can fail at any moment —
// no key, rate limit, Redis down, network — and the answer is always the
// same: fall back to engine 1 silently, for the rest of the session, and
// never surface an error. Someone talking to their grandmother should not
// be shown a provider outage.
//
// No voice CLONING anywhere. The app holds no recording of anyone who has
// died, so there is nothing to clone from; and if there were, a synthetic
// copy of a real person's voice is a decision a family would have to make
// deliberately, not a checkbox in a settings popup.

/** Chrome truncates long utterances and stalls after ~15s. Chunk under both. */
const MAX_CHUNK_CHARS = 200;
/**
 * The premium route's own cap, mirrored here.
 *
 * Not to save a round trip — to keep the failure PROPORTIONATE. The route
 * answers 400 for anything longer, and a 400 is indistinguishable from an
 * outage at the fetch, so one unusually long anecdote used to switch the
 * paid voice off for the rest of the visit. A reply the route would refuse
 * is spoken locally and nothing is latched.
 */
const MAX_REMOTE_CHARS = 1200;
/** Chrome stops speaking after ~15s unless nudged. Nudge every 10. */
const KEEPALIVE_MS = 10_000;
const MUTE_KEY = "ft-reunion-muted";

function readMuted(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(MUTE_KEY) === "1";
  } catch {
    // Safari in private mode, or a browser with storage blocked. Not
    // being able to REMEMBER the preference is no reason not to have one.
    return false;
  }
}

function writeMuted(value: boolean): void {
  try {
    window.localStorage.setItem(MUTE_KEY, value ? "1" : "0");
  } catch {
    /* ignore — see readMuted */
  }
}

/**
 * Split a reply into utterances the browser will actually finish.
 *
 * Sentence-first, because a break mid-clause is audible; only a sentence
 * that is itself over the limit gets cut at a word boundary.
 */
export function chunkForSpeech(text: string, max = MAX_CHUNK_CHARS): string[] {
  const sentences = text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?…])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const out: string[] = [];
  let buffer = "";
  for (const sentence of sentences) {
    if (sentence.length > max) {
      if (buffer) {
        out.push(buffer);
        buffer = "";
      }
      let rest = sentence;
      while (rest.length > max) {
        const cut = rest.lastIndexOf(" ", max);
        const at = cut > max * 0.5 ? cut : max;
        out.push(rest.slice(0, at).trim());
        rest = rest.slice(at).trim();
      }
      if (rest) buffer = rest;
      continue;
    }
    if (!buffer) buffer = sentence;
    else if (buffer.length + 1 + sentence.length <= max) buffer += ` ${sentence}`;
    else {
      out.push(buffer);
      buffer = sentence;
    }
  }
  if (buffer) out.push(buffer);
  return out;
}

/**
 * Best available system voice for a locale and a recorded gender.
 *
 * A heuristic on the voice NAME, because the Web Speech API exposes no
 * gender field and never has. It is wrong sometimes; being wrong costs a
 * slightly off voice, and the alternative — no preference at all — is
 * wrong far more often.
 */
export function pickVoice(
  voices: SpeechSynthesisVoice[],
  locale: Locale,
  gender: "M" | "V" | "X"
): SpeechSynthesisVoice | null {
  const prefix = locale;
  const matching = voices.filter((v) => v.lang?.toLowerCase().startsWith(prefix));
  const pool = matching.length > 0 ? matching : voices;
  if (pool.length === 0) return null;

  // Two corrections worth stating, because both were silently wrong:
  //
  //  * "xander" belongs to the male alternation ONLY. It is the standard
  //    nl-NL male system voice on macOS and Windows and is usually first
  //    in getVoices(), so listing it under `female` handed every Dutch
  //    woman in the archive a man's voice on the very first match.
  //  * Word boundaries, not bare substrings. Unanchored, "male" matches
  //    inside "Female" and "man" inside "Woman" — so the male branch
  //    happily picked a voice literally named for the other gender.
  const female = /\b(female|vrouw|woman|samantha|fenna|lotte|ellen|karen|serena|zira|ava|emma|nora|claire)\b/i;
  const male = /\b(male|man|xander|daniel|alex|fred|thomas|george|mark|ruben|bram)\b/i;
  const wanted = gender === "V" ? female : gender === "M" ? male : null;
  if (wanted) {
    const hit = pool.find((v) => wanted.test(v.name));
    if (hit) return hit;
  }
  // Local voices beat network ones: they start instantly and keep working
  // when the connection doesn't.
  return pool.find((v) => v.localService) ?? pool[0];
}

export interface SpeechController {
  speak: (text: string) => void;
  stop: () => void;
  speaking: boolean;
  muted: boolean;
  toggleMuted: () => void;
  /** True once premium voice has failed and we've dropped to the browser. */
  degraded: boolean;
  /** False when this tree has voice switched off entirely. */
  available: boolean;
}

export function useSpeech({
  treeId,
  mode,
  locale,
  gender,
}: {
  treeId: string;
  mode: ReunionVoice;
  locale: Locale;
  gender: "M" | "V" | "X";
}): SpeechController {
  const [speaking, setSpeaking] = useState(false);
  const [muted, setMuted] = useState(false);
  const [degraded, setDegraded] = useState(false);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  // Bumped on every stop(), so a chunk queue or a fetch started for an
  // earlier reply can tell that it has been superseded and bail rather
  // than talking over the new one.
  const generationRef = useRef(0);

  const available = mode !== "off";

  useEffect(() => {
    setMuted(readMuted()); // eslint-disable-line react-hooks/set-state-in-effect
  }, []);

  // getVoices() is empty until the engine has loaded them, and the event
  // that says so fires once, early, and sometimes before this mounts.
  // Read now AND listen; whichever wins, wins.
  useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const read = () => setVoices(window.speechSynthesis.getVoices());
    read();
    window.speechSynthesis.addEventListener("voiceschanged", read);
    return () => window.speechSynthesis.removeEventListener("voiceschanged", read);
  }, []);

  const stop = useCallback(() => {
    generationRef.current += 1;
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.src = "";
    }
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    setSpeaking(false);
  }, []);

  // Leaving the scene must not leave a voice talking to an empty room.
  useEffect(() => stop, [stop]);

  const speakLocally = useCallback(
    (text: string, generation: number) => {
      if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
      const synth = window.speechSynthesis;
      const chunks = chunkForSpeech(text);
      if (chunks.length === 0) return;

      const voice = pickVoice(voices, locale, gender);
      setSpeaking(true);

      // Chrome's speech engine stops after roughly fifteen seconds unless
      // something pokes it. pause()+resume() is the long-standing
      // workaround and is harmless on engines that don't need it.
      const keepalive = window.setInterval(() => {
        if (synth.speaking) {
          synth.pause();
          synth.resume();
        }
      }, KEEPALIVE_MS);

      let index = 0;
      const next = () => {
        if (generationRef.current !== generation) {
          window.clearInterval(keepalive);
          return;
        }
        if (index >= chunks.length) {
          window.clearInterval(keepalive);
          setSpeaking(false);
          return;
        }
        const utterance = new SpeechSynthesisUtterance(chunks[index]);
        index += 1;
        if (voice) utterance.voice = voice;
        utterance.lang = voice?.lang ?? (locale === "pl" ? "pl-PL" : locale === "nl" ? "nl-NL" : "en-GB");
        // Slightly under default on both: an ancestor who gabbles is a
        // robot, and the small drop in pitch reads as age rather than as
        // an effect.
        utterance.rate = 0.94;
        utterance.pitch = 0.96;
        utterance.onend = next;
        utterance.onerror = () => {
          window.clearInterval(keepalive);
          // Generation-guarded, exactly like next() above. cancel() fires
          // an "interrupted" error on the utterance it stopped, and it
          // fires it in a LATER task — so an unguarded handler belonging
          // to the reply we just interrupted lands after its replacement
          // has started and switches the speaking glow off for the whole
          // of it. The portrait then sits inert while a voice talks.
          if (generationRef.current === generation) setSpeaking(false);
        };
        synth.speak(utterance);
      };
      next();
    },
    [voices, locale, gender]
  );

  const speakRemotely = useCallback(
    async (text: string, generation: number) => {
      setSpeaking(true);
      try {
        const res = await fetch(`/api/trees/${treeId}/ai/reunion/tts`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ text, locale, gender }),
        });
        if (!res.ok) throw new Error(`tts ${res.status}`);
        const blob = await res.blob();
        if (generationRef.current !== generation) return;

        const url = URL.createObjectURL(blob);
        objectUrlRef.current = url;
        // Fully configured BEFORE it is handed to the ref. Reusing and
        // re-pointing one long-lived element would mean mutating
        // something the hook already owns, and a stale `onended` from the
        // previous reply firing against the new one.
        const audio = new Audio(url);
        audio.onended = () => {
          if (generationRef.current === generation) setSpeaking(false);
        };
        audio.onerror = () => {
          if (generationRef.current === generation) setSpeaking(false);
        };
        audioRef.current = audio;
        await audio.play();
      } catch {
        // Silently, permanently, for this session. The visitor gets the
        // browser's voice from here on and is told nothing, because there
        // is nothing they could do about it and nothing they lost that is
        // worth interrupting a conversation to mention.
        if (generationRef.current !== generation) return;
        setDegraded(true);
        speakLocally(text, generation);
      }
    },
    [treeId, locale, gender, speakLocally]
  );

  const speak = useCallback(
    (text: string) => {
      if (!available || muted) return;
      const clean = text.trim();
      if (!clean) return;
      // stop(), not a bare speechSynthesis.cancel(): the premium engine
      // plays through an <audio> element that cancel() knows nothing
      // about, so a new reply used to start while the previous one was
      // still talking — two voices, half a sentence apart, in a scene
      // whose entire premise is that one person is speaking.
      stop();
      const generation = generationRef.current;
      if (mode === "elevenlabs" && !degraded && clean.length <= MAX_REMOTE_CHARS) {
        void speakRemotely(clean, generation);
      } else {
        speakLocally(clean, generation);
      }
    },
    [available, muted, mode, degraded, stop, speakRemotely, speakLocally]
  );

  const toggleMuted = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      writeMuted(next);
      if (next) stop();
      return next;
    });
  }, [stop]);

  return { speak, stop, speaking, muted, toggleMuted, degraded, available };
}
