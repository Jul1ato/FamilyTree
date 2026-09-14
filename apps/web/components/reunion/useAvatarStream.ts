"use client";

import { useCallback, useEffect, useRef, useState } from "react";

// Layer 2: the photograph that actually moves and speaks.
//
// WebRTC against D-ID, with every byte of signalling relayed through our
// own route — the client never sees the provider's key, its stream ids or
// its endpoints. It holds one opaque session key we minted, and the
// server decides what that key is allowed to do.
//
// The single most important property of this file is that it is NON-FATAL
// BY CONSTRUCTION. Every failure path — no key, budget spent, ICE never
// connects, the tab sleeps, a refused utterance, the five-minute stop —
// ends in exactly one place: `live` goes false, the still portrait
// underneath is already mounted, and the conversation carries on with the
// browser's voice. There is no error state a visitor can get stuck in,
// because there is no error worth interrupting this particular
// conversation for.
//
// Three timers, and the difference between them is the whole cost model:
//
//   * SESSION — armed once, at connect, and NEVER re-armed. It is the
//     hard stop, and it exists to bound the bill. It fires 30s before the
//     server-side binding expires so our own DELETE always beats the TTL.
//   * IDLE — re-armed on every utterance. A stream nobody has spoken to
//     in ninety seconds is a stream somebody walked away from; closing it
//     is RESUMABLE, and the next thing said re-opens one.
//   * SPEAKING — a duration estimate that drives nothing but the glow.
//
// Conflating the first two is how a five-minute cap silently becomes
// unbounded: every reply pushes the stop another five minutes out.

/** Hard stop, 30s inside the server's 330s binding TTL. Never re-armed. */
const SESSION_MS = 5 * 60 * 1000;
/** Tear down a stream nobody is talking to. Resumable. */
const IDLE_MS = 90 * 1000;

/** Why a stream stopped — which decides whether it may start again. */
type EndReason = "idle" | "ended" | "failed" | "gone";

export interface AvatarStream {
  /** True when a remote track is playing. The scene swaps on this alone. */
  live: boolean;
  speaking: boolean;
  failed: boolean;
  /** True after the five-minute stop. Deliberate, and not an error. */
  ended: boolean;
  /** True while the first frame is still being negotiated. */
  connecting: boolean;
  mediaStream: MediaStream | null;
  speak: (text: string) => void;
  /** Drop the layer from outside — see the implementation. */
  fail: () => void;
  /**
   * Ask for a stream again after an idle close. A no-op unless the last
   * stop was the resumable one — the hard stop and every failure stay
   * stopped, which is what makes them caps rather than suggestions.
   */
  resume: () => void;
  close: () => void;
}

interface CreateReply {
  ok?: boolean;
  sessionKey?: string;
  offer?: RTCSessionDescriptionInit;
  iceServers?: RTCIceServer[];
}

export function useAvatarStream({
  treeId,
  personId,
  locale,
  enabled,
}: {
  treeId: string;
  personId: string;
  /** Sent once, at create, and stored with the binding so the moving
   *  portrait speaks in the same voice the audio layer would have used. */
  locale: "nl" | "en" | "pl";
  enabled: boolean;
}): AvatarStream {
  const [live, setLive] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [failed, setFailed] = useState(false);
  const [ended, setEnded] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [mediaStream, setMediaStream] = useState<MediaStream | null>(null);
  // Bumped by resume(). The connect effect depends on it, so incrementing
  // it is how "open another stream" is expressed without a second copy of
  // the connect logic.
  const [attempt, setAttempt] = useState(0);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const sessionKeyRef = useRef<string | null>(null);
  const closedRef = useRef(false);
  // Separate refs on purpose — see the header. speak() may clear the idle
  // and speaking timers and must never be able to reach the session one.
  const sessionTimerRef = useRef<number | null>(null);
  const idleTimerRef = useRef<number | null>(null);
  const speakTimerRef = useRef<number | null>(null);
  /** Whether the last stop left the door open. Read by resume(). */
  const resumableRef = useRef(false);

  const post = useCallback(
    async (body: Record<string, unknown>): Promise<Response> =>
      fetch(`/api/trees/${treeId}/ai/reunion/stream`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    [treeId]
  );

  const teardown = useCallback(
    (reason: EndReason) => {
      if (closedRef.current) return;
      closedRef.current = true;
      for (const ref of [sessionTimerRef, idleTimerRef, speakTimerRef]) {
        if (ref.current !== null) window.clearTimeout(ref.current);
        ref.current = null;
      }
      const key = sessionKeyRef.current;
      sessionKeyRef.current = null;
      pcRef.current?.close();
      pcRef.current = null;
      setLive(false);
      setSpeaking(false);
      setConnecting(false);
      setMediaStream(null);
      // Only an idle close may be reopened. The hard stop is the bill's
      // ceiling and a failure is a failure; both stay shut.
      resumableRef.current = reason === "idle";
      if (reason === "ended") setEnded(true);
      if (reason === "failed") setFailed(true);
      if (key) {
        // keepalive, NOT sendBeacon: rejectCrossSite reads Origin and
        // Sec-Fetch-Site, which a beacon doesn't reliably set, and it
        // gives us control of the Content-Type. The server-side TTL is
        // the real backstop for a tab that simply dies.
        void fetch(`/api/trees/${treeId}/ai/reunion/stream`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          keepalive: true,
          body: JSON.stringify({ action: "close", sessionKey: key }),
        }).catch(() => {});
      }
    },
    [treeId]
  );

  const close = useCallback(() => teardown("gone"), [teardown]);

  /**
   * Drop the moving face from outside the hook.
   *
   * The one failure the WebRTC lifecycle cannot see: the browser refusing
   * to autoplay a video that carries sound. Nothing errors, the track is
   * fine, `live` stays true — and every reply is then routed to a video
   * nobody is playing, so the conversation goes completely silent. The
   * player reports it here and the ladder degrades as it does for
   * everything else.
   */
  const fail = useCallback(() => teardown("failed"), [teardown]);

  const resume = useCallback(() => {
    if (!resumableRef.current) return;
    resumableRef.current = false;
    setAttempt((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    closedRef.current = false;
    let cancelled = false;
    setConnecting(true); // eslint-disable-line react-hooks/set-state-in-effect

    (async () => {
      try {
        const res = await post({ action: "create", personId, locale });
        if (!res.ok) throw new Error(`create ${res.status}`);
        const data = (await res.json()) as CreateReply;
        if (!data.sessionKey || !data.offer) throw new Error("create: bad reply");
        if (cancelled || closedRef.current) return;
        sessionKeyRef.current = data.sessionKey;

        const pc = new RTCPeerConnection({ iceServers: data.iceServers ?? [] });
        pcRef.current = pc;

        pc.ontrack = (e) => {
          if (cancelled || closedRef.current) return;
          setMediaStream(e.streams[0] ?? null);
          setLive(true);
          setConnecting(false);
          // Armed HERE, not in speak(), because this is the moment the
          // stream starts costing money. In the ordinary flow the
          // greeting has already been voiced locally by the time the
          // track arrives, so a visitor who reads it and walks away never
          // calls speak() at all — and an idle timer that only exists
          // once somebody has spoken never applies to the one stream
          // nobody ever spoke to. Without this it runs the full five
          // minutes instead of ninety seconds.
          if (idleTimerRef.current !== null) window.clearTimeout(idleTimerRef.current);
          idleTimerRef.current = window.setTimeout(() => teardown("idle"), IDLE_MS);
        };
        pc.onicecandidate = (e) => {
          if (!e.candidate || !sessionKeyRef.current) return;
          void post({
            action: "ice",
            sessionKey: sessionKeyRef.current,
            candidate: e.candidate.candidate,
            sdpMid: e.candidate.sdpMid,
            sdpMLineIndex: e.candidate.sdpMLineIndex,
          }).catch(() => {});
        };
        pc.onconnectionstatechange = () => {
          if (
            pc.connectionState === "failed" ||
            pc.connectionState === "closed" ||
            pc.connectionState === "disconnected"
          ) {
            teardown("failed");
          }
        };

        await pc.setRemoteDescription(data.offer);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        if (cancelled || closedRef.current) return;

        const sdpRes = await post({
          action: "sdp",
          sessionKey: data.sessionKey,
          answer: { type: answer.type, sdp: answer.sdp },
        });
        if (!sdpRes.ok) throw new Error(`sdp ${sdpRes.status}`);

        // The hard stop. Armed exactly once, in its own ref, so that no
        // amount of conversation can push it further out — a runaway
        // per-minute bill is the one failure this feature cannot have.
        sessionTimerRef.current = window.setTimeout(
          () => teardown("ended"),
          SESSION_MS
        );
      } catch {
        if (cancelled) return;
        // Every one of these lands here, and every one of them means the
        // same thing to the visitor: the picture doesn't move today.
        teardown("failed");
      }
    })();

    return () => {
      cancelled = true;
      teardown("gone");
    };
  }, [enabled, personId, locale, attempt, post, teardown]);

  // A tab that is closed or navigated away from must not leave a stream
  // burning. pagehide fires where unload does not (bfcache, mobile).
  useEffect(() => {
    if (!enabled) return;
    // "idle", not "gone": on mobile this fires when the visitor glances
    // at a notification, and the component is never unmounted. Marking it
    // unresumable killed the moving portrait for the rest of the visit
    // with no line of text to explain why — for the most common
    // interruption there is.
    const onHide = () => teardown("idle");
    window.addEventListener("pagehide", onHide);
    return () => window.removeEventListener("pagehide", onHide);
  }, [enabled, teardown]);

  const speak = useCallback(
    (text: string) => {
      const key = sessionKeyRef.current;
      if (!key || !live) return;
      setSpeaking(true);

      // Idle only. The session stop lives in its own ref and is not
      // touched here.
      if (idleTimerRef.current !== null) window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = window.setTimeout(() => teardown("idle"), IDLE_MS);

      void post({ action: "speak", sessionKey: key, text })
        .then((res) => {
          if (res.ok) return;
          // A refused utterance is not a cosmetic problem: the overlay
          // routes speech on `live` alone, so leaving it true would mean
          // this reply — and every one after it — is voiced by nobody.
          // Drop the layer and the browser's voice takes over.
          teardown("failed");
        })
        .catch(() => teardown("failed"));

      // D-ID reports playback state over its data channel, which the
      // proxy does not relay. A duration estimate is enough for what this
      // drives — the portrait's warm glow — and being a second out is
      // invisible. Roughly fourteen characters a second, floored at two.
      const estimateMs = Math.max(2000, (text.length / 14) * 1000);
      if (speakTimerRef.current !== null) window.clearTimeout(speakTimerRef.current);
      speakTimerRef.current = window.setTimeout(() => setSpeaking(false), estimateMs);
    },
    [live, post, teardown]
  );

  return {
    live,
    speaking,
    failed,
    ended,
    connecting,
    mediaStream,
    speak,
    fail,
    resume,
    close,
  };
}
