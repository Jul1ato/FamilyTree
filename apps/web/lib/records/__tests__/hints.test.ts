import { describe, expect, it } from "vitest";
import {
  buildHintSummary,
  composeMatchName,
  FLOOD_CAP,
  FLOOD_THRESHOLD,
  floodGuard,
  scoreHint,
  type HintCandidate,
} from "../hints";
import type { OpenarchMatchDoc } from "../providers/openarch-client";

function doc(over: Partial<OpenarchMatchDoc> = {}): OpenarchMatchDoc {
  return {
    archiveCode: "frl",
    identifier: "0cd78bdf-1c0b-21ec-2628-bd30ddc44b47",
    archive: "AlleFriezen",
    eventType: "Geboorte",
    place: "Achtkarspelen",
    sourceType: "BS Geboorte",
    url: "https://www.openarchieven.nl/frl:0cd78bdf-1c0b-21ec-2628-bd30ddc44b47",
    ...over,
  };
}

function candidate(over: Partial<HintCandidate> = {}): HintCandidate {
  return {
    name: "Willem de Groot",
    firstName: "Willem",
    surname: "de Groot",
    birthPlace: "Achtkarspelen",
    deathPlace: null,
    ...over,
  };
}

describe("scoreHint", () => {
  it("starts at 40 — match.json already matched name and birth year", () => {
    const score = scoreHint(
      doc({ sourceType: "Passenger registers", place: "Rotterdam" }),
      candidate({ birthPlace: null, deathPlace: null })
    );
    expect(score).toBe(40);
  });

  it("adds 25 for civil registration (BS)", () => {
    const score = scoreHint(
      doc({ sourceType: "BS Geboorte" }),
      candidate({ birthPlace: null, deathPlace: null })
    );
    expect(score).toBe(65);
  });

  it("adds 10 for a church register (DTB)", () => {
    const score = scoreHint(
      doc({ sourceType: "DTB Dopen" }),
      candidate({ birthPlace: null, deathPlace: null })
    );
    expect(score).toBe(50);
  });

  it("adds 5 for a population register", () => {
    const score = scoreHint(
      doc({ sourceType: "Bevolkingsregister" }),
      candidate({ birthPlace: null, deathPlace: null })
    );
    expect(score).toBe(45);
  });

  it("adds 20 when the record's place corroborates the person's birth or death place", () => {
    const score = scoreHint(
      doc({ sourceType: "Passenger registers", place: "Achtkarspelen" }),
      candidate({ birthPlace: "Achtkarspelen", deathPlace: null })
    );
    expect(score).toBe(60);
  });

  it("stacks source tier and place, capped at 100", () => {
    const score = scoreHint(
      doc({ sourceType: "BS Geboorte", place: "Achtkarspelen" }),
      candidate({ birthPlace: "Achtkarspelen", deathPlace: null })
    );
    expect(score).toBe(85);
  });

  it("matches on death place too", () => {
    const score = scoreHint(
      doc({ sourceType: "Passenger registers", place: "Apeldoorn" }),
      candidate({ birthPlace: "Achtkarspelen", deathPlace: "Apeldoorn" })
    );
    expect(score).toBe(60);
  });
});

describe("floodGuard", () => {
  it("does nothing under the threshold", () => {
    const score = floodGuard(FLOOD_THRESHOLD, doc(), candidate({ birthPlace: null }), 65);
    expect(score).toBe(65);
  });

  it("caps an uncorroborated hit once the result set floods", () => {
    const score = floodGuard(
      FLOOD_THRESHOLD + 1,
      doc({ place: "Rotterdam" }),
      candidate({ birthPlace: "Achtkarspelen", deathPlace: null }),
      65
    );
    expect(score).toBe(FLOOD_CAP);
  });

  it("leaves a place-corroborated hit alone even when flooded", () => {
    const score = floodGuard(
      500,
      doc({ place: "Achtkarspelen" }),
      candidate({ birthPlace: "Achtkarspelen", deathPlace: null }),
      85
    );
    expect(score).toBe(85);
  });

  it("caps down even a high score once flooded and uncorroborated", () => {
    const score = floodGuard(500, doc({ place: "Rotterdam" }), candidate({ birthPlace: null }), 85);
    expect(score).toBe(FLOOD_CAP);
  });

  it("is a no-op below the cap regardless of flood status", () => {
    const score = floodGuard(500, doc({ place: "Rotterdam" }), candidate({ birthPlace: null }), 10);
    expect(score).toBe(10);
  });
});

describe("composeMatchName", () => {
  it("prefers first name + surname", () => {
    expect(
      composeMatchName({ name: "Willem de Groot (Wim)", firstName: "Willem", surname: "de Groot" })
    ).toBe("Willem de Groot");
  });

  it("falls back to the bare name when parts are missing", () => {
    expect(composeMatchName({ name: "N.N. de Groot", firstName: "", surname: "" })).toBe(
      "N.N. de Groot"
    );
  });
});

describe("buildHintSummary", () => {
  it("carries exactly what a reviewer needs, nothing about anyone else", () => {
    const summary = buildHintSummary(doc(), "Willem de Groot", 1880);
    expect(summary).toEqual({
      matched_name: "Willem de Groot",
      birth_year: 1880,
      eventtype: "Geboorte",
      eventplace: "Achtkarspelen",
      sourcetype: "BS Geboorte",
      archive: "AlleFriezen",
    });
  });
});
