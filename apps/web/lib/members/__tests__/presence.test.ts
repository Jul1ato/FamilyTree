import { expect, it } from "vitest";
import { presenceLabel } from "../presence";
import { translate, type Locale } from "@/lib/i18n/translations";
const now = Date.parse("2026-09-08T12:00:00Z");
const label = (age: number | null, locale: Locale = "en") => presenceLabel(age === null ? null : new Date(now - age).toISOString(), now, locale, (key, vars) => translate(locale, key, vars));
it("does not invent activity for members without a heartbeat", () => {
  expect(label(null)).toEqual({ online: false, label: "Last seen unavailable" });
});
it("expires online status when heartbeats stop", () => {
  expect(label(89_999).online).toBe(true);
  expect(label(90_000)).toEqual({ online: false, label: "Last seen 1 minute ago" });
});
it("localizes minutes, hours and older dates", () => {
  expect(label(300_000).label).toBe("Last seen 5 minutes ago");
  expect(label(7_200_000).label).toBe("Last seen 2 hours ago");
  expect(label(300_000, "nl").label).toBe("Laatst gezien 5 minuten geleden");
  expect(label(172_800_000).label).toContain("6 Sept 2026");
});
