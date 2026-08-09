import { describe, expect, it } from "vitest";
import { isDistinctiveKey, phoneticKey, phoneticPrefix } from "../phonetic";
import { fold } from "@/lib/text/fold";

const key = (s: string) => phoneticKey(fold(s));

describe("phoneticKey — Dutch spelling variants", () => {
  // The cases this whole module exists for. Each pair is one family
  // written by two clerks, and each pair must land on one key.
  const sameSound: Array<[string, string]> = [
    ["Janszen", "Jansen"],
    ["Janssen", "Jansen"],
    ["Janzen", "Jansen"],
    ["Meijer", "Meyer"],
    ["Meijer", "Meier"],
    ["Cornelis", "Kornelis"],
    ["Christiaan", "Kristiaan"],
    ["Groot", "Grood"],
    ["Groote", "Groot"],
    ["Bakker", "Backer"],
    ["Philips", "Filips"],
    ["Willemsz", "Willems"],
    ["Theodorus", "Teodorus"],
    ["Huijbers", "Huybers"],
    ["Smit", "Smid"],
  ];

  it.each(sameSound)("%s and %s key alike", (a, b) => {
    expect(key(a)).toBe(key(b));
  });

  // The key is coarse by construction, so what it must still refuse are
  // the differences that survive being spoken: a consonant that is
  // present in one name and absent in the other.
  const differentSound: Array<[string, string]> = [
    ["Xanten", "Santen"],
    ["Groot", "Groen"],
    ["Schouten", "Schoute"],
    ["Jansen", "Janssens"],
    ["Bakker", "Bakkers"],
  ];

  it.each(differentSound)("%s and %s key apart", (a, b) => {
    expect(key(a)).not.toBe(key(b));
  });

  // Documented, not accidental: vowels after the first position carry no
  // code, so these collide. The ranker is built knowing they do — a
  // phonetic hit scores below every literal one precisely because of
  // this, and a test that pretended otherwise would be hiding the
  // trade-off rather than recording it.
  it.each([
    ["Bakker", "Bekker"],
    ["Jansen", "Hansen"],
    ["Groot", "Grote"],
  ])("%s and %s collide — the known cost of coding sound", (a, b) => {
    expect(key(a)).toBe(key(b));
  });

  it("codes the whole word, unlike Soundex's four characters", () => {
    // Soundex truncates and would fuse these two; the tail is the only
    // thing that distinguishes them.
    expect(key("Wijngaarden")).not.toBe(key("Wijngaardenberg"));
  });

  it("puts the first letter through the same table as the rest", () => {
    // Soundex keeps the initial verbatim, which is what makes it unable
    // to see C and K as one sound.
    expect(key("Klaas")).toBe(key("Claas"));
  });

  it("is empty for a token with no codeable sound", () => {
    expect(key("h")).toBe("");
    expect(key("")).toBe("");
  });
});

describe("isDistinctiveKey", () => {
  it("rejects a one-consonant key", () => {
    // "Jan" and "Anna" both code to 06. Letting that count as a match
    // makes every short first name a hit for every other one.
    expect(key("Jan")).toBe(key("Anna"));
    expect(isDistinctiveKey(key("Jan"))).toBe(false);
  });

  it("accepts a short key that is all consonant", () => {
    // "Meijer" is 67 — two characters, two sounds, and the case the
    // whole module was written for.
    expect(isDistinctiveKey(key("Meijer"))).toBe(true);
  });

  it("accepts ordinary surnames", () => {
    for (const n of ["Jansen", "Groot", "Bakker", "Wijngaarden"]) {
      expect(isDistinctiveKey(key(n))).toBe(true);
    }
  });
});

describe("phoneticPrefix", () => {
  it("links an abbreviated patronymic to its full form", () => {
    // "Jansz" is the clerk's shorthand for "Janszoon".
    expect(phoneticPrefix(key("Jansz"), key("Jansen"))).toBe(true);
  });

  it("is symmetric", () => {
    expect(phoneticPrefix(key("Jansen"), key("Jansz"))).toBe(true);
  });

  it("is false for equal keys — that is a stronger relationship", () => {
    expect(phoneticPrefix(key("Jansen"), key("Janssen"))).toBe(false);
  });

  it("refuses to draw conclusions from very short keys", () => {
    // Two-digit keys are shared by hundreds of names; a prefix match
    // between them carries no information.
    expect(phoneticPrefix("67", "6786")).toBe(false);
  });
});
