// Unit tests for the Dutch-aware name split/compose/match helpers in
// lib/names.ts. These back the person drawer's name-fields sync
// (see tests/tree/name-fields-sync.test.tsx for the form-level
// behavior); this file only exercises the pure functions.

import { describe, it, expect } from "vitest";
import { splitFullName, composeFullName, nameMatchesParts } from "@/lib/names";

describe("splitFullName", () => {
  it("splits voornamen / tussenvoegsel / achternaam ('van der' particle)", () => {
    expect(splitFullName("Dirk Jacobus van der Laan")).toEqual({
      firstName: "Dirk Jacobus",
      middleName: "van der",
      surname: "Laan",
    });
  });

  it("with no particle, the last token is the surname and the rest voornamen", () => {
    expect(splitFullName("Twan Ferdinand Nieuwets")).toEqual({
      firstName: "Twan Ferdinand",
      middleName: "",
      surname: "Nieuwets",
    });
  });

  it("collapses a double space between voornamen", () => {
    expect(splitFullName("Eloise  Marilene Pieta Luteijn")).toEqual({
      firstName: "Eloise Marilene Pieta",
      middleName: "",
      surname: "Luteijn",
    });
  });

  it("recognizes the two-word particle \"in 't\"", () => {
    expect(splitFullName("Jan in 't Veld")).toEqual({
      firstName: "Jan",
      middleName: "in 't",
      surname: "Veld",
    });
  });

  it("recognizes the single-word particle \"de\"", () => {
    expect(splitFullName("Anna de Vries")).toEqual({
      firstName: "Anna",
      middleName: "de",
      surname: "Vries",
    });
  });

  it("particle first, no voornamen", () => {
    expect(splitFullName("van der Laan")).toEqual({
      firstName: "",
      middleName: "van der",
      surname: "Laan",
    });
  });

  it("a single token is treated as a voornaam", () => {
    expect(splitFullName("Jan")).toEqual({
      firstName: "Jan",
      middleName: "",
      surname: "",
    });
  });

  it("empty string yields all-empty parts", () => {
    expect(splitFullName("")).toEqual({ firstName: "", middleName: "", surname: "" });
  });

  it("whitespace-only string yields all-empty parts", () => {
    expect(splitFullName("   ")).toEqual({ firstName: "", middleName: "", surname: "" });
  });

  it("mid-typing: particle trailing with nothing after it yet", () => {
    expect(splitFullName("Dirk Jacobus van der")).toEqual({
      firstName: "Dirk Jacobus",
      middleName: "van der",
      surname: "",
    });
  });

  it("particle matched case-insensitively, original casing preserved", () => {
    expect(splitFullName("Anna Van Dam")).toEqual({
      firstName: "Anna",
      middleName: "Van",
      surname: "Dam",
    });
  });

  it("longest particle at the earliest position wins ('van der' beats 'van')", () => {
    // Same rule as the primary "Dirk Jacobus van der Laan" case, isolated:
    // at the position where "van" first matches, "van der" is also a
    // valid (longer) particle, and the longer match must be taken.
    expect(splitFullName("Willem van der Berg")).toEqual({
      firstName: "Willem",
      middleName: "van der",
      surname: "Berg",
    });
  });

  it("the earliest particle position wins even when a longer particle appears later", () => {
    // "van" first matches at index 1 (tokens[2] is "Dijk", so "van der"/
    // "van den"/etc. do NOT match there — the longer particle only shows
    // up later, at "van der Berg"). The earliest, shorter match must be
    // taken instead of scanning ahead for a longer one; everything after
    // the chosen particle span becomes the surname as-is.
    expect(splitFullName("Klaas van Dijk van der Berg")).toEqual({
      firstName: "Klaas",
      middleName: "van",
      surname: "Dijk van der Berg",
    });
  });
});

describe("composeFullName", () => {
  it("joins all three non-empty parts with single spaces", () => {
    expect(
      composeFullName({ firstName: "Dirk Jacobus", middleName: "van der", surname: "Laan" })
    ).toBe("Dirk Jacobus van der Laan");
  });

  it("skips an empty middleName", () => {
    expect(
      composeFullName({ firstName: "Twan Ferdinand", middleName: "", surname: "Nieuwets" })
    ).toBe("Twan Ferdinand Nieuwets");
  });

  it("skips empty firstName and middleName", () => {
    expect(composeFullName({ firstName: "", middleName: "", surname: "Laan" })).toBe("Laan");
  });

  it("all empty parts compose to an empty string", () => {
    expect(composeFullName({ firstName: "", middleName: "", surname: "" })).toBe("");
  });

  it("a lone middleName composes on its own", () => {
    expect(composeFullName({ firstName: "", middleName: "van der", surname: "" })).toBe(
      "van der"
    );
  });
});

describe("nameMatchesParts", () => {
  it("true when name equals composeFullName(parts) exactly", () => {
    const parts = { firstName: "Dirk Jacobus", middleName: "van der", surname: "Laan" };
    expect(nameMatchesParts("Dirk Jacobus van der Laan", parts)).toBe(true);
  });

  it("true modulo internal double spaces in the name", () => {
    const parts = { firstName: "Dirk Jacobus", middleName: "van der", surname: "Laan" };
    expect(nameMatchesParts("Dirk  Jacobus   van der  Laan", parts)).toBe(true);
  });

  it("true modulo leading/trailing whitespace in the name", () => {
    const parts = { firstName: "Twan Ferdinand", middleName: "", surname: "Nieuwets" };
    expect(nameMatchesParts("  Twan Ferdinand Nieuwets  ", parts)).toBe(true);
  });

  it("true when both the name and the parts are empty", () => {
    const empty = { firstName: "", middleName: "", surname: "" };
    expect(nameMatchesParts("", empty)).toBe(true);
  });

  it("true when the name is whitespace-only and the parts are empty", () => {
    const empty = { firstName: "", middleName: "", surname: "" };
    expect(nameMatchesParts("   ", empty)).toBe(true);
  });

  it("false when the parts are out of sync with the name (legacy row)", () => {
    // The exact shape of the no-clobber regression this work fixes: the
    // name carries voornamen the parts row never captured.
    const parts = { firstName: "Markus", middleName: "", surname: "Luteijn" };
    expect(nameMatchesParts("Markus Stoffel Jan Luteijn", parts)).toBe(false);
  });
});
