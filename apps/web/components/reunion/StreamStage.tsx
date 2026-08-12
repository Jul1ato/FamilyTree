"use client";

import { useEffect, useRef } from "react";
import type { AvatarStream } from "./useAvatarStream";

// The moving portrait, painted into exactly the frame the still one
// occupied.
//
// Same inset, same object-fit, same vignette above it — so the swap from
// photograph to video is a dissolve rather than a cut, and so a failure
// back the other way is equally invisible. The still image stays mounted
// underneath the whole time (LivingPortrait keeps rendering it at
// opacity-0); this is a layer over it, never a replacement for it.
//
// muted={false} on purpose: the voice IS the stream here. autoPlay with
// sound needs a user gesture in every modern browser — and there always
// is one, because nobody reaches this without pressing "Step in".

export function StreamStage({ stream }: { stream: AvatarStream }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const fail = stream.fail;

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.srcObject = stream.mediaStream;
    // A rejected play() is not an error worth SHOWING — but it is very
    // much one worth acting on. Safari's "Stop Media with Sound", or any
    // browser that no longer counts the "Step in" click as a fresh
    // gesture, rejects here; the track keeps arriving and nothing throws,
    // so `live` would stay true and every reply would be sent to a video
    // nobody is playing. That is the one failure that ends in silence
    // rather than in a still portrait, so it is reported and the layer is
    // dropped like any other.
    void el.play().catch(() => fail());
    return () => {
      el.srcObject = null;
    };
  }, [stream.mediaStream, fail]);

  if (!stream.mediaStream) return null;

  return (
    <video
      ref={videoRef}
      autoPlay
      playsInline
      className="pointer-events-none absolute inset-0 h-full w-full object-contain"
    />
  );
}
