import type { Locale, TranslationFn } from "@/lib/i18n/translations";

export const ONLINE_WINDOW_MS = 90_000;

export function presenceLabel(lastSeen: string | null, now: number, locale: Locale, t: TranslationFn) {
  const seen = lastSeen ? Date.parse(lastSeen) : NaN;
  if (!Number.isFinite(seen)) return { online: false, label: t("presenceUnknown") };
  const elapsed = Math.max(0, now - seen);
  if (elapsed < ONLINE_WINDOW_MS) return { online: true, label: t("presenceOnline") };
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: "always" });
  const date = elapsed < 3_600_000
    ? relative.format(-Math.floor(elapsed / 60_000), "minute")
    : elapsed < 86_400_000
      ? relative.format(-Math.floor(elapsed / 3_600_000), "hour")
      : new Intl.DateTimeFormat(locale === "pl" ? "pl-PL" : locale === "en" ? "en-GB" : "nl-NL", {
          dateStyle: "medium", timeStyle: "short",
        }).format(seen);
  return { online: false, label: t("presenceLastSeen", { date }) };
}
