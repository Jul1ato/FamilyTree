import { resolveLocale } from "./locales";
import { cookies } from "next/headers";
import {
  translate,
  type Locale,
  type TranslationKey,
  type TranslationFn,
} from "./translations";

export async function getLocale(): Promise<Locale> {
  const store = await cookies();
  const value = store.get("locale")?.value;
  return resolveLocale(value);
}

export async function getT(): Promise<TranslationFn> {
  const locale = await getLocale();
  return (key: TranslationKey, vars?: Record<string, string | number>) =>
    translate(locale, key, vars);
}

/**
 * getT() for code paths where a missing cookie store must not become a
 * 500 — server actions and route handlers that only need a message
 * string. Falls back to English rather than throwing.
 */
export async function getTSafe(): Promise<TranslationFn> {
  try {
    return await getT();
  } catch {
    return (key: TranslationKey, vars?: Record<string, string | number>) =>
      translate("en", key, vars);
  }
}
