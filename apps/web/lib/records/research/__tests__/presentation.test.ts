import { expect, it } from "vitest";
import { claimLabel, compareEvidenceDates } from "../presentation";
import type { Evidence } from "../contracts";
it("sorts European and ISO dates chronologically without inventing precision", () => {
  const rows = ["12-04-1871", "1850", "1800-01-30", "", "02-01-1872"].map(
    (dateRaw) => ({ hit: { dateRaw } }) as Evidence,
  );
  expect(rows.sort(compareEvidenceDates).map((e) => e.hit.dateRaw)).toEqual([
    "1800-01-30",
    "1850",
    "12-04-1871",
    "02-01-1872",
    "",
  ]);
});
it("uses readable Dutch and English field labels", () => {
  expect(claimLabel("birthDateRaw", "nl")).toBe("Geboortedatum");
  expect(claimLabel("birthDateRaw", "en")).toBe("Birth date");
});
