import { describe, expect, it } from "vitest";
import { translations, translate } from "@/lib/i18n/translations";
import { isLocale, resolveLocale, intlLocale } from "@/lib/i18n/locales";
import { languageInstruction } from "@/lib/records/research/scope";

it("has complete Polish copy with identical interpolation placeholders", () => {
  expect(Object.keys(translations.pl).sort()).toEqual(Object.keys(translations.en).sort());
  for (const key of Object.keys(translations.en) as (keyof typeof translations.en)[]) {
    const placeholders = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
    expect(translations.pl[key].trim(), key).not.toBe("");
    expect(placeholders(translations.pl[key]), key).toEqual(placeholders(translations.en[key]));
  }
});
describe("shared locale resolution", () => {
  it("preserves all supported preferences and safely defaults invalid ones", () => {
    for (const locale of ["nl", "en", "pl"] as const) {
      expect(isLocale(locale)).toBe(true);
      expect(resolveLocale(locale)).toBe(locale);
    }
    for (const value of [null, undefined, "fr", "", {}, "PL"]) {
      expect(isLocale(value)).toBe(false);
      expect(resolveLocale(value)).toBe("nl");
      expect(resolveLocale(value, "en")).toBe("en");
    }
    expect(intlLocale("pl")).toBe("pl-PL");
  });
  it("keeps genealogical distinctions and source names", () => {
    expect(translate("pl", "eventBaptism")).toBe("Chrzest");
    expect(translate("pl", "eventMarriageBanns")).toBe("Zapowiedzi małżeńskie");
    expect(translate("pl", "inviteEmailSubject", { treeName: "Van der Meer" })).toContain("Van der Meer");
    expect(languageInstruction("pl")).toContain("Polish");
  });
});
