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

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.srcObject = stream.mediaStream;
    // A rejected play() is not an error worth showing: the portrait
    // underneath is still there and the browser voice still speaks.
    void el.play().catch(() => {});
    return () => {
      el.srcObject = null;
    };
  }, [stream.mediaStream]);

  if (!stream.mediaStream) return null;

  return (
    <video
      ref={videoRef}
      autoPlay
      playsInline
      style={{ objectPosition: "center 30%" }}
      className="pointer-events-none absolute inset-0 h-full w-full object-cover"
    />
  );
}
