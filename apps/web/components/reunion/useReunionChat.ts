"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale } from "@/lib/i18n/context";
import type { TranslationFn, TranslationKey } from "@/lib/i18n/translations";
import type { ReunionPhotoRef } from "@/lib/ai/reunion";
import type { AiChatTurn } from "@/lib/ai/proposals";

// One conversation with one ancestor.
//
// Deliberately in memory and nowhere else. There is no transcript table,
// no localStorage draft, no server-side log of what was said — the
// interstitial promises "nothing you say here is saved", and this is
// where that promise is actually kept. Closing the overlay unmounts this
// hook and the conversation is gone.
//
// The consequence is that a retry has to preserve the transcript itself,
// which is why a failed turn leaves `entries` alone and only sets
// `error`: losing four exchanges to one 502 would be the cruellest
// possible failure mode for this particular feature.

export interface ReunionEntry {
  id: number;
  role: "user" | "assistant";
  text: string;
  photos: ReunionPhotoRef[];
}

/** Server error codes → the key the scene renders. */
const ERROR_KEYS: Record<string, TranslationKey> = {
  rate_limited: "reunionRateLimited",
  daily_limit: "reunionDailyLimit",
  disabled: "reunionDisabled",
  not_eligible: "reunionNotEligible",
  not_found: "reunionNotFound",
  unauthorized: "reunionSignedOut",
  forbidden: "reunionSignedOut",
  not_configured: "reunionNotConfigured",
};

export function reunionErrorText(code: string | null, t: TranslationFn): string {
  if (!code) return t("reunionFailed");
  const key = ERROR_KEYS[code];
  return key ? t(key) : t("reunionFailed");
}

interface Reply {
  ok?: boolean;
  thin?: boolean;
  refusal?: boolean;
  text?: string;
  photos?: ReunionPhotoRef[];
  error?: string;
}

let nextId = 1;

export function useReunionChat(treeId: string, personId: string) {
  const { locale } = useLocale();
  const [entries, setEntries] = useState<ReunionEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [thin, setThin] = useState(false);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  /** Set when the model declined — rendered as our own neutral line. */
  const [refused, setRefused] = useState(false);
  // The greeting fires from an effect that must run exactly once, and
  // React 18's development StrictMode deliberately mounts twice. A ref,
  // not state: a second mount must not be able to observe a stale `false`
  // and send a second greeting (which is a second paid API call).
  const greetedRef = useRef(false);
  // Read inside send() instead of closed over, so the callback stays
  // stable and the composer doesn't re-render on every reply. Synced in
  // an effect rather than assigned during render: a ref written while
  // rendering is a value React is allowed to throw away.
  const entriesRef = useRef<ReunionEntry[]>([]);
  useEffect(() => {
    entriesRef.current = entries;
  }, [entries]);

  const post = useCallback(
    async (body: Record<string, unknown>): Promise<Reply | null> => {
      const res = await fetch(`/api/trees/${treeId}/ai/reunion/chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ personId, locale, ...body }),
      });
      let data: Reply | null = null;
      try {
        data = (await res.json()) as Reply;
      } catch {
        data = null;
      }
      if (!res.ok) {
        setErrorCode(data?.error ?? null);
        setFailed(true);
        return null;
      }
      return data;
    },
    [treeId, personId, locale]
  );

  const absorb = useCallback((data: Reply) => {
    if (data.thin) {
      setThin(true);
      return;
    }
    if (data.refusal) {
      setRefused(true);
      return;
    }
    const text = (data.text ?? "").trim();
    if (!text) {
      setFailed(true);
      return;
    }
    setEntries((prev) => [
      ...prev,
      { id: nextId++, role: "assistant", text, photos: data.photos ?? [] },
    ]);
  }, []);

  /** The arrival. Fired once, behind the interstitial, so its latency is
   *  spent on the staging rather than on a spinner. */
  const greet = useCallback(async () => {
    if (greetedRef.current) return;
    greetedRef.current = true;
    setBusy(true);
    setFailed(false);
    setRefused(false);
    setErrorCode(null);
    const data = await post({ intent: "greeting" });
    if (data) absorb(data);
    setBusy(false);
  }, [post, absorb]);

  const send = useCallback(
    async (raw: string) => {
      const text = raw.trim();
      if (!text || busy) return;
      setFailed(false);
      setRefused(false);
      setErrorCode(null);
      // The history sent to the server is what was on screen BEFORE this
      // message — the route appends the new one itself, so including it
      // here would send it twice.
      const history: AiChatTurn[] = entriesRef.current.map((e) => ({
        role: e.role,
        text: e.text,
      }));
      setEntries((prev) => [
        ...prev,
        { id: nextId++, role: "user", text, photos: [] },
      ]);
      setBusy(true);
      const data = await post({ message: text, history });
      if (data) absorb(data);
      setBusy(false);
    },
    [busy, post, absorb]
  );

  /** Re-send the last thing the visitor said, transcript intact. */
  const retry = useCallback(async () => {
    const lastUser = [...entriesRef.current].reverse().find((e) => e.role === "user");
    if (!lastUser) {
      greetedRef.current = false;
      await greet();
      return;
    }
    setFailed(false);
    setErrorCode(null);
    const history: AiChatTurn[] = entriesRef.current
      .slice(0, entriesRef.current.lastIndexOf(lastUser))
      .map((e) => ({ role: e.role, text: e.text }));
    setBusy(true);
    const data = await post({ message: lastUser.text, history });
    if (data) absorb(data);
    setBusy(false);
  }, [post, absorb, greet]);

  return { entries, busy, thin, failed, refused, errorCode, greet, send, retry };
}
