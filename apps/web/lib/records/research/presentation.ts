import { parseDateParts } from "@/lib/date";
import { yearOf } from "../match";
import type { Evidence } from "./contracts";

const polishClaims: Record<string, string> = {
  name: "Imię i nazwisko", firstName: "Imię", middleName: "Pozostałe imiona", surname: "Nazwisko",
  birthDateRaw: "Data urodzenia", deathDateRaw: "Data zgonu", birthPlace: "Miejsce urodzenia", deathPlace: "Miejsce zgonu",
  occupation: "Zawód", residence: "Miejsce zamieszkania", ageAtRecord: "Wiek podany w akcie", gender: "Płeć",
  role: "Rola w akcie", relationship: "Pokrewieństwo",
};
const labels: Record<string, [string, string]> = {
  name: ["Full name", "Volledige naam"],
  firstName: ["First name", "Voornaam"],
  middleName: ["Middle name", "Overige voornamen"],
  surname: ["Surname", "Achternaam"],
  birthDateRaw: ["Birth date", "Geboortedatum"],
  deathDateRaw: ["Death date", "Overlijdensdatum"],
  birthPlace: ["Birthplace", "Geboorteplaats"],
  deathPlace: ["Place of death", "Overlijdensplaats"],
  occupation: ["Occupation", "Beroep"],
  residence: ["Residence", "Woonplaats"],
  ageAtRecord: ["Age in this record", "Leeftijd in deze akte"],
  gender: ["Gender", "Geslacht"],
  role: ["Role in this record", "Rol in deze akte"],
  relationship: ["Relationship", "Familieverband"],
};
export function claimLabel(field: string, locale: string) {
  if (locale === "pl") return polishClaims[field] ?? field;
  return labels[field]?.[locale === "nl" ? 1 : 0] ?? field;
}
export function mentionLabel(evidence: Evidence, ref: string) {
  return evidence.plan?.record.persons.find((p) => p.ref === ref)?.name || ref;
}
export function compareEvidenceDates(a: Evidence, b: Evidence) {
  const key = (e: Evidence) => {
    const parts = parseDateParts(e.hit.dateRaw);
    const year = parts?.y ?? yearOf(e.hit.dateRaw);
    return year === null
      ? Number.MAX_SAFE_INTEGER
      : year * 10000 + (parts?.m ?? 0) * 100 + (parts?.d ?? 0);
  };
  return key(a) - key(b);
}
