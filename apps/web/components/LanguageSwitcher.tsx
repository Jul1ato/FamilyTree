"use client";
import { LOCALES, LANGUAGE_NAMES, type Locale } from "@/lib/i18n/locales";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { useLocale } from "@/lib/i18n/context";

export function LanguageSwitcher() {
  const router = useRouter();
  const { locale, setLocale } = useLocale();
  const [, startTransition] = useTransition();

  function change(next: Locale) {
    setLocale(next);
    // Client copy updates immediately; refresh server strings in background.
    startTransition(() => {
      router.refresh();
    });
  }

  return (
    <select
      aria-label="Language / Taal / Język"
      value={locale}
      onChange={(event) => change(event.target.value as Locale)}
      className="rounded border border-neutral-200 bg-white px-2 py-1 text-xs text-neutral-700"
    >
      {LOCALES.map((language) => <option key={language} value={language}>{LANGUAGE_NAMES[language]}</option>)}
    </select>
  );
}
