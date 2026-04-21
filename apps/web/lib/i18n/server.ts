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
  return value === "en" ? "en" : "nl";
}

export async function getT(): Promise<TranslationFn> {
  const locale = await getLocale();
  return (key: TranslationKey, vars?: Record<string, string | number>) =>
    translate(locale, key, vars);
}
