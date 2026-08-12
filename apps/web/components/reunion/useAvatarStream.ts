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
// connects, the tab sleeps, the provider 500s, the five-minute stop —
// ends in exactly one place: `live` goes false, the still portrait
// underneath is already mounted, and the conversation carries on with the
// browser's voice. There is no error state a visitor can get stuck in,
// because there is no error worth interrupting this particular
// conversation for.

/** Hard stop. Matches the server-side binding TTL — see the route. */
const SESSION_MS = 5 * 60 * 1000;
/** Tear down a stream nobody is talking to. */
const IDLE_MS = 90 * 1000;

export interface AvatarStream {
  /** True when a remote track is playing. The scene swaps on this alone. */
  live: boolean;
  speaking: boolean;
  failed: boolean;
  mediaStream: MediaStream | null;
  speak: (text: string) => void;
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
  enabled,
}: {
  treeId: string;
  personId: string;
  enabled: boolean;
}): AvatarStream {
  const [live, setLive] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [failed, setFailed] = useState(false);
  const [mediaStream, setMediaStream] = useState<MediaStream | null>(null);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const sessionKeyRef = useRef<string | null>(null);
  const timersRef = useRef<number[]>([]);
  const closedRef = useRef(false);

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
    (opts: { tellServer: boolean }) => {
      if (closedRef.current) return;
      closedRef.current = true;
      for (const id of timersRef.current) window.clearTimeout(id);
      timersRef.current = [];
      const key = sessionKeyRef.current;
      sessionKeyRef.current = null;
      pcRef.current?.close();
      pcRef.current = null;
      setLive(false);
      setSpeaking(false);
      setMediaStream(null);
      if (opts.tellServer && key) {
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

  const close = useCallback(() => teardown({ tellServer: true }), [teardown]);

  useEffect(() => {
    if (!enabled) return;
    closedRef.current = false;
    let cancelled = false;

    (async () => {
      try {
        const res = await post({ action: "create", personId });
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
            setFailed(true);
            teardown({ tellServer: true });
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

        // The hard stop. The server's binding expires at the same moment
        // and is not renewed — a runaway per-minute bill is the one
        // failure this feature genuinely cannot have.
        timersRef.current.push(
          window.setTimeout(() => teardown({ tellServer: true }), SESSION_MS)
        );
      } catch {
        if (cancelled) return;
        // Every one of these lands here, and every one of them means the
        // same thing to the visitor: the picture doesn't move today.
        setFailed(true);
        teardown({ tellServer: true });
      }
    })();

    return () => {
      cancelled = true;
      teardown({ tellServer: true });
    };
  }, [enabled, personId, post, teardown]);

  // A tab that is closed or navigated away from must not leave a stream
  // burning. pagehide fires where unload does not (bfcache, mobile).
  useEffect(() => {
    if (!enabled) return;
    const onHide = () => teardown({ tellServer: true });
    window.addEventListener("pagehide", onHide);
    return () => window.removeEventListener("pagehide", onHide);
  }, [enabled, teardown]);

  const speak = useCallback(
    (text: string) => {
      const key = sessionKeyRef.current;
      if (!key || !live) return;
      setSpeaking(true);
      // Idle teardown is re-armed on every utterance rather than run on a
      // timer: a stream nobody has spoken to in ninety seconds is a
      // stream somebody walked away from.
      for (const id of timersRef.current) window.clearTimeout(id);
      timersRef.current = [
        window.setTimeout(() => teardown({ tellServer: true }), IDLE_MS),
        window.setTimeout(() => teardown({ tellServer: true }), SESSION_MS),
      ];
      void post({ action: "speak", sessionKey: key, text })
        .then((res) => {
          if (!res.ok) setSpeaking(false);
        })
        .catch(() => setSpeaking(false));
      // D-ID reports playback state over its data channel, which the
      // proxy does not relay. A duration estimate is enough for what this
      // drives — the portrait's warm glow — and being a second out is
      // invisible. Roughly fourteen characters a second, floored at two.
      const estimateMs = Math.max(2000, (text.length / 14) * 1000);
      timersRef.current.push(
        window.setTimeout(() => setSpeaking(false), estimateMs)
      );
    },
    [live, post, teardown]
  );

  return { live, speaking, failed, mediaStream, speak, close };
}
