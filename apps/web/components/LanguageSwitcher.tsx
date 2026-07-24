"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { useLocale } from "@/lib/i18n/context";

export function LanguageSwitcher() {
  const router = useRouter();
  const { locale, setLocale } = useLocale();
  const [, startTransition] = useTransition();

  function toggle() {
    const next = locale === "nl" ? "en" : "nl";
    setLocale(next);
    // Client copy updates immediately; refresh server strings in background.
    startTransition(() => {
      router.refresh();
    });
  }

  return (
    <button
      type="button"
      onClick={toggle}
      className="text-xs text-neutral-500 hover:text-neutral-900"
    >
      {locale === "nl" ? "English" : "Nederlands"}
    </button>
  );
}
