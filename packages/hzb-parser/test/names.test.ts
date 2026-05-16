import { test } from "node:test";
import assert from "node:assert/strict";
import { extractNickname, normalizeSurname } from "../src/domain.js";

// ─── normalizeSurname ──────────────────────────────────────────────────

test("normalizeSurname: 'Groot, de' → 'de Groot'", () => {
  const r = normalizeSurname("Groot, de");
  assert.equal(r.surname, "de Groot");
  assert.equal(r.changed, true);
});

test("normalizeSurname: 'Berg, van der' → 'van der Berg'", () => {
  const r = normalizeSurname("Berg, van der");
  assert.equal(r.surname, "van der Berg");
  assert.equal(r.changed, true);
});

test("normalizeSurname: longest particle wins ('van der' not 'van')", () => {
  // Regex alternation is ordered longest-first so 'van der' matches before 'van'.
  const r = normalizeSurname("Berg, van der");
  assert.equal(r.surname, "van der Berg");
});

test("normalizeSurname: 'Wal, in de' → 'in de Wal'", () => {
  const r = normalizeSurname("Wal, in de");
  assert.equal(r.surname, "in de Wal");
});

test("normalizeSurname: 'Heide, ten' → 'ten Heide'", () => {
  const r = normalizeSurname("Heide, ten");
  assert.equal(r.surname, "ten Heide");
});

test("normalizeSurname: case-insensitive input, canonical lowercase particle", () => {
  const r = normalizeSurname("Groot, DE");
  assert.equal(r.surname, "de Groot");
  assert.equal(r.changed, true);
});

test("normalizeSurname: no comma → pass-through", () => {
  const r = normalizeSurname("Smith-Jones");
  assert.equal(r.surname, "Smith-Jones");
  assert.equal(r.changed, false);
});

test("normalizeSurname: already canonical → pass-through", () => {
  const r = normalizeSurname("de Groot");
  assert.equal(r.surname, "de Groot");
  assert.equal(r.changed, false);
});

test("normalizeSurname: unknown particle → pass-through (not a known tussenvoegsel)", () => {
  // 'McDonald, ye' is not a Dutch particle — must not be rewritten.
  const r = normalizeSurname("McDonald, ye");
  assert.equal(r.surname, "McDonald, ye");
  assert.equal(r.changed, false);
});

test("normalizeSurname: empty string → pass-through", () => {
  const r = normalizeSurname("");
  assert.equal(r.surname, "");
  assert.equal(r.changed, false);
});

test("normalizeSurname: 'Hart, 't' → ''t Hart' (apostrophe-t contraction)", () => {
  const r = normalizeSurname("Hart, 't");
  assert.equal(r.surname, "'t Hart");
  assert.equal(r.changed, true);
});

test("normalizeSurname: 'Hoog, van 't' → 'van 't Hoog'", () => {
  const r = normalizeSurname("Hoog, van 't");
  assert.equal(r.surname, "van 't Hoog");
  assert.equal(r.changed, true);
});

test("normalizeSurname: 'Veld, in 't' → 'in 't Veld'", () => {
  const r = normalizeSurname("Veld, in 't");
  assert.equal(r.surname, "in 't Veld");
  assert.equal(r.changed, true);
});

test("normalizeSurname: 'Boy, Du' → 'du Boy' (French, canonical lowercase)", () => {
  const r = normalizeSurname("Boy, Du");
  assert.equal(r.surname, "du Boy");
  assert.equal(r.changed, true);
});

test("normalizeSurname: 'Clercq, Le' → 'le Clercq'", () => {
  const r = normalizeSurname("Clercq, Le");
  assert.equal(r.surname, "le Clercq");
  assert.equal(r.changed, true);
});

test("normalizeSurname: 'Weiler, Von' → 'von Weiler' (German)", () => {
  const r = normalizeSurname("Weiler, Von");
  assert.equal(r.surname, "von Weiler");
  assert.equal(r.changed, true);
});

test("normalizeSurname: 'Bye, de La' → 'de la Bye'", () => {
  const r = normalizeSurname("Bye, de La");
  assert.equal(r.surname, "de la Bye");
  assert.equal(r.changed, true);
});

test("normalizeSurname: 'Vaaten, bij de' → 'bij de Vaaten'", () => {
  const r = normalizeSurname("Vaaten, bij de");
  assert.equal(r.surname, "bij de Vaaten");
  assert.equal(r.changed, true);
});

test("mapPersoon integration: name column particle case-normalized when name already contains non-inverted form", async () => {
  // Source of the edge case: Haza puts the particle in the NAAM (full name)
  // column with its original capitalization ("Jan Du Boy") but stores the
  // inverted form in NAAM_L ("Boy, Du"). After normalization, both columns
  // should converge on the canonical lowercase particle.
  const { parseHzbBuffer } = await import("../src/index.js");
  const header = Buffer.alloc(16);
  const body =
    [
      `PERSOON,0000000001,"01-01-2026 00:00:00",ID,NAAM,NAAM_F,NAAM_F_SND,NAAM_M,NAAM_M_SND,NAAM_L,NAAM_L_SND,NAAM_T,NAAM_FMT,ROEPNAAM,GESLACHT,NOTITIES,XMEMO,PERIODE,PERIODE_2,PERIODETOT,PERIODETOT_2,EIGENCODE,KLEUR,BEGINDATUM,WEDUWEDATUM,KINDERENDATUM,ERFGENAMENDATUM,EINDDATUM,PERS_NUMMER,SOORT_PERS_NUMMER,IDSTAT,CHANGED,USERID,Z_REC_FLAG,GEBOORTEPLAATS,OVERLIJDENSPLAATS,GEBOORTE,OVERLIJDEN,INLEVEN,PRIVACY_MELDING,PRIVACY_VERIFICATIE,PRIVACY_TOESTEMMING,HUIDIG_ADRES,FAVORIET,IS_MERGED,HTML_DATUM,TELEFOON1,TELEFOON2,EMAIL,HUIDIG_ADRES_DATUM,SORTEERSLEUTEL`,
      // id=1: name has non-canonical "Du Boy", surname has inverted "Boy, Du"
      `1,"Jan Du Boy",Jan,,,,"Boy, Du",,,,,M,,,,,,,,,,,,,,,,,,,,,,,G,,J,,,,,,,,,,,,`,
      `RELATIE,0000000000,"01-01-2026 00:00:00",ID,PERSOON1,PERSOON1_WS,PERSOON1_SEQ,PERSOON2,PERSOON2_WS,PERSOON2_SEQ,RELATIE,XMEMO,EIGENCODE,KINDERTAL,IDSTAT,CHANGED,USERID,Z_REC_FLAG,FAVORIET,PERIODE,PERIODE_2,PERIODETOT,PERIODETOT_2,HUWELIJKSPLAATS,HUWELIJK,IS_MERGED,NOTITIES`,
    ].join("\r\n") + "\r\n";
  const r = parseHzbBuffer(Buffer.concat([header, Buffer.from(body, "latin1")]));
  const p = r.persons.find((x) => x.id === 1);
  assert.ok(p);
  assert.equal(p!.name, "Jan du Boy", "name particle lowercased in place");
  assert.equal(p!.surname, "du Boy");
});

// ─── extractNickname ───────────────────────────────────────────────────

test("extractNickname: '(Piet)' in full name → moved", () => {
  const r = extractNickname("Pieter (Piet) Groot", "Pieter", "", "");
  assert.equal(r.nickname, "Piet");
  assert.equal(r.name, "Pieter Groot");
  assert.equal(r.changed, true);
});

test("extractNickname: '(Piet)' in first_name → moved, stripped from first", () => {
  const r = extractNickname("Pieter Groot", "Pieter (Piet)", "", "");
  assert.equal(r.nickname, "Piet");
  assert.equal(r.firstName, "Pieter");
});

test("extractNickname: '(Piet)' in middle_name → moved, stripped from middle", () => {
  const r = extractNickname("Pieter Jan Groot", "Pieter", "Jan (Piet)", "");
  assert.equal(r.nickname, "Piet");
  assert.equal(r.middleName, "Jan");
});

test("extractNickname: existing nickname → never clobbered", () => {
  const r = extractNickname("Pieter (Piet) Groot", "Pieter", "", "Piet");
  assert.equal(r.nickname, "Piet");
  assert.equal(r.name, "Pieter (Piet) Groot", "name left alone");
  assert.equal(r.changed, false);
});

test("extractNickname: denylist rejects '(Amsterdam)'", () => {
  const r = extractNickname("Iemand (Amsterdam)", "Iemand", "", "");
  assert.equal(r.nickname, "");
  assert.equal(r.name, "Iemand (Amsterdam)");
  assert.equal(r.changed, false);
});

test("extractNickname: denylist rejects '(Kerk)'", () => {
  const r = extractNickname("Iets (Kerk)", "Iets", "", "");
  assert.equal(r.nickname, "");
  assert.equal(r.changed, false);
});

test("extractNickname: two-word bracket rejected (regex demands single word)", () => {
  // The regex only matches word chars — a space inside the bracket breaks the
  // match entirely, so "(Academisch Ziekenhuis)" is left alone.
  const r = extractNickname(
    "Bron (Academisch Ziekenhuis)",
    "Bron",
    "",
    ""
  );
  assert.equal(r.nickname, "");
  assert.equal(r.changed, false);
});

test("extractNickname: digit inside bracket rejected", () => {
  const r = extractNickname("Persoon (P123)", "Persoon", "", "");
  assert.equal(r.nickname, "");
  assert.equal(r.changed, false);
});

test("extractNickname: bracket equal to first_name rejected (redundant, not a nickname)", () => {
  const r = extractNickname("Pieter (Pieter) Groot", "Pieter", "", "");
  assert.equal(r.nickname, "");
  assert.equal(r.changed, false);
});

test("extractNickname: bracket equal to middle_name (case-insensitive) rejected", () => {
  const r = extractNickname("Pieter Jan (JAN) Groot", "Pieter", "Jan", "");
  assert.equal(r.nickname, "");
  assert.equal(r.changed, false);
});

test("extractNickname: short single-letter bracket '(J)' rejected (min length 2)", () => {
  // NICKNAME_RE demands {1,30} after the leading capital → total 2-31 chars.
  const r = extractNickname("Jan (J) Groot", "Jan", "", "");
  assert.equal(r.nickname, "");
  assert.equal(r.changed, false);
});

test("extractNickname: Dutch diacritic '(René)' accepted", () => {
  const r = extractNickname("Renaat (René) Vis", "Renaat", "", "");
  assert.equal(r.nickname, "René");
  assert.equal(r.name, "Renaat Vis");
  assert.equal(r.changed, true);
});

test("extractNickname: no parenthetical → unchanged", () => {
  const r = extractNickname("Pieter Groot", "Pieter", "", "");
  assert.equal(r.nickname, "");
  assert.equal(r.name, "Pieter Groot");
  assert.equal(r.changed, false);
});

test("extractNickname: strip leaves single spaces, no leading/trailing whitespace", () => {
  const r = extractNickname("Pieter  (Piet)  de Groot", "Pieter", "", "");
  assert.equal(r.nickname, "Piet");
  assert.equal(r.name, "Pieter de Groot");
});

test("extractNickname: hyphenated bracket '(Jan-Piet)' accepted", () => {
  const r = extractNickname("Johannes (Jan-Piet) Vis", "Johannes", "", "");
  assert.equal(r.nickname, "Jan-Piet");
  assert.equal(r.name, "Johannes Vis");
});

test("extractNickname: empty fields handled", () => {
  const r = extractNickname("", "", "", "");
  assert.equal(r.nickname, "");
  assert.equal(r.changed, false);
});
