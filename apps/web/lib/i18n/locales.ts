/** Shared by UI, API routes and background email jobs. */
export const LOCALES = ["nl", "en", "pl"] as const;
export type Locale = (typeof LOCALES)[number];
export const LANGUAGE_NAMES: Record<Locale, string> = { nl: "Nederlands", en: "English", pl: "Polski" };
export const APP_NAMES: Record<Locale, string> = { nl: "Stamboom", en: "Family Tree", pl: "Drzewo genealogiczne" };
export function isLocale(value: unknown): value is Locale {
  return value === "nl" || value === "en" || value === "pl";
}
export function resolveLocale(value: unknown, fallback: Locale = "nl"): Locale {
  return isLocale(value) ? value : fallback;
}
export function intlLocale(locale: Locale): string {
  return { nl: "nl-NL", en: "en-GB", pl: "pl-PL" }[locale];
}
